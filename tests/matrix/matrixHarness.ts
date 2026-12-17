import type {
  BaseRole,
  ContributionRequest,
  Cycle,
  CycleStatus,
  Fund,
  FundPermission,
  LedgerTransaction,
  MemberKind,
  PaymentAccount,
  RolloverMode,
  SettlementMode,
  SubGroup,
  Workspace,
  WorkspaceMember,
  WorkspaceMode,
} from '../../src/types/ledger.ts';

export type DocRecord = Record<string, unknown>;
export type DocStore = Map<string, DocRecord>;

export const matrixStore: DocStore = new Map();

export function cloneDoc<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

export function resetMatrixStore(): void {
  matrixStore.clear();
}

export function putStoredDoc(path: string, value: object): void {
  matrixStore.set(path, cloneDoc(value) as DocRecord);
}

export function getStoredDoc<T>(path: string): T | undefined {
  const val = matrixStore.get(path);
  return val ? (cloneDoc(val) as T) : undefined;
}

export function listCollectionDocs<T>(collectionPath: string): T[] {
  const prefix = `${collectionPath}/`;
  const items: T[] = [];
  for (const [k, v] of matrixStore.entries()) {
    if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
      items.push(cloneDoc(v) as T);
    }
  }
  return items;
}

function applyDocPatch(target: DocRecord, patch: DocRecord): DocRecord {
  const next = cloneDoc(target);
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === 'object' && '__arrayUnion' in v) {
      const additions = (v as { __arrayUnion: unknown[] }).__arrayUnion;
      const prev = Array.isArray(next[k]) ? [...(next[k] as unknown[])] : [];
      for (const item of additions) {
        if (!prev.includes(item)) prev.push(item);
      }
      next[k] = prev;
      continue;
    }
    if (v && typeof v === 'object' && '__arrayRemove' in v) {
      const removals = new Set((v as { __arrayRemove: unknown[] }).__arrayRemove);
      const prev = Array.isArray(next[k]) ? (next[k] as unknown[]) : [];
      next[k] = prev.filter((item) => !removals.has(item));
      continue;
    }
    if (v && typeof v === 'object' && '__deleteField' in v) {
      if (k.includes('.')) {
        const parts = k.split('.');
        let cursor: DocRecord | undefined = next;
        for (let i = 0; i < parts.length - 1; i += 1) {
          const child: unknown = cursor?.[parts[i]];
          cursor = child && typeof child === 'object' ? (child as DocRecord) : undefined;
        }
        if (cursor) delete cursor[parts[parts.length - 1]];
      } else {
        delete next[k];
      }
      continue;
    }
    if (k.includes('.')) {
      const parts = k.split('.');
      let cursor: DocRecord = next;
      for (let i = 0; i < parts.length - 1; i += 1) {
        const part = parts[i];
        if (!cursor[part] || typeof cursor[part] !== 'object') {
          cursor[part] = {};
        }
        cursor = cursor[part] as DocRecord;
      }
      cursor[parts[parts.length - 1]] = cloneDoc(v);
    } else {
      next[k] = cloneDoc(v);
    }
  }
  return next;
}

function makeDocRef(segments: string[]) {
  const path = segments.join('/');
  return {
    path,
    id: segments[segments.length - 1] || '',
  };
}

function makeSnap(path: string, id: string) {
  const data = matrixStore.get(path);
  return {
    id,
    ref: makeDocRef(path.split('/')),
    exists: () => data !== undefined,
    data: () => (data ? cloneDoc(data) : undefined),
  };
}

function readFieldPath(doc: DocRecord, field: string): unknown {
  if (!field.includes('.')) return doc[field];
  let cursor: unknown = doc;
  for (const part of field.split('.')) {
    if (!cursor || typeof cursor !== 'object') return undefined;
    cursor = (cursor as DocRecord)[part];
  }
  return cursor;
}

type QueryConstraint =
  | { type: 'where'; field: string; op: string; value: unknown }
  | { type: 'orderBy'; field: string; dir: string }
  | { type: 'limit'; n: number };

let txQueue: Promise<void> = Promise.resolve();

export function createFirestoreMockExports() {
  return {
    arrayUnion: (...items: unknown[]) => ({ __arrayUnion: items }),
    arrayRemove: (...items: unknown[]) => ({ __arrayRemove: items }),
    deleteField: () => ({ __deleteField: true }),
    serverTimestamp: () => new Date().toISOString(),
    Timestamp: {
      now: () => ({ toDate: () => new Date() }),
      fromDate: (d: Date) => ({ toDate: () => d }),
    },
    collection: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
    doc: (_db: unknown, ...segments: string[]) => makeDocRef(segments),
    where: (field: string, op: string, value: unknown): QueryConstraint => ({
      type: 'where',
      field,
      op,
      value,
    }),
    orderBy: (field: string, dir = 'asc'): QueryConstraint => ({
      type: 'orderBy',
      field,
      dir,
    }),
    limit: (n: number): QueryConstraint => ({ type: 'limit', n }),
    query: (ref: { path: string }, ...constraints: QueryConstraint[]) => ({ ref, constraints }),
    getDoc: async (ref: { path: string; id: string }) => makeSnap(ref.path, ref.id),
    getDocs: async (q: { ref?: { path: string }; path?: string; constraints?: QueryConstraint[] }) => {
      const colPath = q.ref?.path ?? q.path ?? '';
      const prefix = `${colPath}/`;
      let docs = Array.from(matrixStore.entries())
        .filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
        .map(([k, v]) => {
          const parts = k.split('/');
          return {
            id: parts[parts.length - 1],
            ref: makeDocRef(parts),
            exists: () => true,
            data: () => cloneDoc(v),
          };
        });

      for (const c of q.constraints ?? []) {
        if (c.type === 'where') {
          docs = docs.filter((d) => {
            const actual = readFieldPath(d.data(), c.field);
            switch (c.op) {
              case '==':
                return actual === c.value;
              case '!=':
                return actual !== c.value;
              case 'in':
                return Array.isArray(c.value) && c.value.includes(actual);
              case 'array-contains':
                return Array.isArray(actual) && actual.includes(c.value);
              case '>':
                return typeof actual === 'number' && typeof c.value === 'number' && actual > c.value;
              case '>=':
                return typeof actual === 'number' && typeof c.value === 'number' && actual >= c.value;
              case '<':
                return typeof actual === 'number' && typeof c.value === 'number' && actual < c.value;
              case '<=':
                return typeof actual === 'number' && typeof c.value === 'number' && actual <= c.value;
              default:
                return true;
            }
          });
        } else if (c.type === 'orderBy') {
          const dir = c.dir === 'desc' ? -1 : 1;
          docs = [...docs].sort((a, b) => {
            const av = readFieldPath(a.data(), c.field);
            const bv = readFieldPath(b.data(), c.field);
            if (av === bv) return 0;
            if (av === undefined) return -1 * dir;
            if (bv === undefined) return 1 * dir;
            return String(av).localeCompare(String(bv)) * dir;
          });
        } else if (c.type === 'limit') {
          docs = docs.slice(0, c.n);
        }
      }

      return { empty: docs.length === 0, size: docs.length, docs };
    },
    setDoc: async (ref: { path: string }, data: DocRecord, opts?: { merge?: boolean }) => {
      if (opts?.merge) {
        const prev = matrixStore.get(ref.path) ?? {};
        matrixStore.set(ref.path, applyDocPatch(prev, data));
      } else {
        matrixStore.set(ref.path, cloneDoc(data));
      }
    },
    updateDoc: async (ref: { path: string }, patch: DocRecord) => {
      const cur = matrixStore.get(ref.path);
      if (!cur) throw new Error(`Missing doc for update: ${ref.path}`);
      matrixStore.set(ref.path, applyDocPatch(cur, patch));
    },
    deleteDoc: async (ref: { path: string }) => {
      matrixStore.delete(ref.path);
    },
    onSnapshot: () => () => undefined,
    writeBatch: () => {
      const ops: Array<
        | { type: 'set'; path: string; data: DocRecord; merge?: boolean }
        | { type: 'update'; path: string; patch: DocRecord }
        | { type: 'delete'; path: string }
      > = [];
      return {
        set: (ref: { path: string }, data: DocRecord, opts?: { merge?: boolean }) =>
          ops.push({ type: 'set', path: ref.path, data, merge: opts?.merge }),
        update: (ref: { path: string }, patch: DocRecord) =>
          ops.push({ type: 'update', path: ref.path, patch }),
        delete: (ref: { path: string }) => ops.push({ type: 'delete', path: ref.path }),
        commit: async () => {
          const backup = new Map(
            Array.from(matrixStore.entries()).map(([k, v]) => [k, cloneDoc(v)]),
          );
          try {
            for (const op of ops) {
              if (op.type === 'set') {
                if (op.merge) {
                  const prev = matrixStore.get(op.path) ?? {};
                  matrixStore.set(op.path, applyDocPatch(prev, op.data));
                } else {
                  matrixStore.set(op.path, cloneDoc(op.data));
                }
              } else if (op.type === 'update') {
                const cur = matrixStore.get(op.path);
                if (!cur) throw new Error(`Missing doc in batch.update: ${op.path}`);
                matrixStore.set(op.path, applyDocPatch(cur, op.patch));
              } else {
                matrixStore.delete(op.path);
              }
            }
          } catch (err) {
            matrixStore.clear();
            for (const [k, v] of backup.entries()) matrixStore.set(k, v);
            throw err;
          }
        },
      };
    },
    runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
      const run = txQueue.then(async () => {
        const snapshot = new Map(
          Array.from(matrixStore.entries()).map(([k, v]) => [k, cloneDoc(v)]),
        );
        const pendingWrites: Array<() => void> = [];
        const txApi = {
          get: async (ref: { path: string; id: string }) => makeSnap(ref.path, ref.id),
          set: (ref: { path: string }, data: DocRecord, opts?: { merge?: boolean }) => {
            pendingWrites.push(() => {
              if (opts?.merge) {
                const prev = matrixStore.get(ref.path) ?? {};
                matrixStore.set(ref.path, applyDocPatch(prev, data));
              } else {
                matrixStore.set(ref.path, cloneDoc(data));
              }
            });
          },
          update: (ref: { path: string }, patch: DocRecord) => {
            pendingWrites.push(() => {
              const cur = matrixStore.get(ref.path);
              if (!cur) throw new Error(`Missing doc in tx.update: ${ref.path}`);
              matrixStore.set(ref.path, applyDocPatch(cur, patch));
            });
          },
          delete: (ref: { path: string }) => {
            pendingWrites.push(() => {
              matrixStore.delete(ref.path);
            });
          },
        };
        try {
          const result = await fn(txApi);
          for (const apply of pendingWrites) apply();
          return result;
        } catch (err) {
          matrixStore.clear();
          for (const [k, v] of snapshot.entries()) matrixStore.set(k, v);
          throw err;
        }
      });
      txQueue = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
  };
}

export function createFirebaseLibMockExports(uid = 'uid_owner', email = 'owner@fundhub.cc') {
  return {
    auth: { currentUser: { uid, email } },
    db: {},
    OperationType: {
      CREATE: 'create',
      UPDATE: 'update',
      DELETE: 'delete',
      LIST: 'list',
      GET: 'get',
      WRITE: 'write',
    },
    handleFirestoreError: (err: unknown): never => {
      throw err instanceof Error ? err : new Error(String(err));
    },
  };
}

export const MATRIX_NOW = '2026-12-01T08:00:00.000Z';

export function makeMatrixMember(
  workspaceId: string,
  id: string,
  name: string,
  role: BaseRole,
  kind: MemberKind = 'REAL',
  overrides: Partial<WorkspaceMember> = {},
): WorkspaceMember {
  return {
    id,
    workspace_id: workspaceId,
    user_id: kind === 'REAL' ? `uid_${id}` : '',
    display_name: name,
    member_kind: kind,
    base_role: role,
    default_weight: 1,
    sponsored_by_member_id: '',
    sub_group_id: '',
    claim_token: kind === 'REAL' ? '' : `claim_${id}`,
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: '',
    payment_account_no: '',
    payment_account_name: '',
    created_at: MATRIX_NOW,
    ...overrides,
  };
}

export interface SeededWorkspaceScenario {
  workspace: Workspace;
  cycle: Cycle;
  fund: Fund;
  account: PaymentAccount;
  owner: WorkspaceMember;
  admin: WorkspaceMember;
  approver: WorkspaceMember;
  member: WorkspaceMember;
  viewer: WorkspaceMember;
  allMembers: WorkspaceMember[];
}

export function seedWorkspaceScenario(options?: {
  workspaceId?: string;
  mode?: WorkspaceMode;
  settlementMode?: SettlementMode;
  rolloverMode?: RolloverMode;
  cycleStatus?: CycleStatus;
  approvalRequired?: boolean;
  archived?: boolean;
  openingPoolBalance?: number;
}): SeededWorkspaceScenario {
  const wsId = options?.workspaceId || 'ws_matrix';
  const mode = options?.mode ?? 'GROUP';
  const settlementMode = options?.settlementMode ?? 'POOL_ONLY';
  const rolloverMode = options?.rolloverMode ?? 'FULL_ROLLOVER';
  const cycleStatus = options?.cycleStatus ?? 'OPEN';
  const approvalRequired = options?.approvalRequired ?? mode === 'ORGANIZATION';
  const archived = options?.archived ?? false;

  const owner = makeMatrixMember(wsId, 'owner', 'An (Owner)', 'OWNER', 'REAL');
  const admin = makeMatrixMember(wsId, 'admin', 'Bình (Admin)', 'ADMIN', 'REAL');
  const approver = makeMatrixMember(wsId, 'approver', 'Chi (Approver)', 'APPROVER', 'REAL');
  const member = makeMatrixMember(wsId, 'member', 'Dũng (Member)', 'MEMBER', 'REAL');
  const viewer = makeMatrixMember(wsId, 'viewer', 'Em (Viewer)', 'VIEWER', 'REAL');
  const allMembers = mode === 'PERSONAL' ? [owner] : [owner, admin, approver, member, viewer];

  const workspace: Workspace = {
    id: wsId,
    name: `Quỹ Ma Trận (${mode})`,
    mode,
    base_currency: 'VND',
    approval_required: approvalRequired,
    default_settlement_mode: settlementMode,
    default_rollover_mode: rolloverMode,
    owner_uid: owner.user_id,
    member_uids: allMembers.map((m) => m.user_id).filter(Boolean),
    member_roles: Object.fromEntries(allMembers.map((m) => [m.user_id, m.base_role])),
    next_server_seq: 1,
    last_claimed_member_id: '',
    archived,
    created_at: MATRIX_NOW,
    updated_at: MATRIX_NOW,
  };

  const cycle: Cycle = {
    id: 'cyc_1',
    workspace_id: wsId,
    name: 'Kỳ Tháng 12/2026',
    code: 'CK202612',
    status: cycleStatus,
    settlement_mode: settlementMode,
    rollover_mode: rolloverMode,
    public_token: `pub_${wsId}`,
    privacy_masked: false,
    opening_pool_balance: options?.openingPoolBalance ?? 0,
    source_cycle_id: '',
    start_date: '2026-12-01',
    end_date: '2026-12-31',
    closed_at: cycleStatus === 'CLOSED' ? MATRIX_NOW : '',
    created_at: MATRIX_NOW,
  };

  const fund: Fund = {
    id: 'fnd_main',
    workspace_id: wsId,
    name: 'Quỹ Chung',
    code: 'MAIN',
    budget_cap: 0,
    sub_group_id: '',
    is_active: true,
    created_at: MATRIX_NOW,
  };

  const account: PaymentAccount = {
    id: 'acc_cash',
    workspace_id: wsId,
    name: 'Tiền mặt / Quỹ chính',
    account_type: 'CASH',
    bank_bin: '',
    bank_name: '',
    account_number: '',
    account_holder: '',
    opening_balance: 0,
    currency: 'VND',
    created_at: MATRIX_NOW,
  };

  putStoredDoc(`workspaces/${wsId}`, workspace);
  putStoredDoc(`workspaces/${wsId}/cycles/${cycle.id}`, cycle);
  putStoredDoc(`workspaces/${wsId}/funds/${fund.id}`, fund);
  putStoredDoc(`workspaces/${wsId}/payment_accounts/${account.id}`, account);
  for (const m of allMembers) {
    putStoredDoc(`workspaces/${wsId}/members/${m.id}`, m);
  }

  return {
    workspace,
    cycle,
    fund,
    account,
    owner,
    admin,
    approver,
    member,
    viewer,
    allMembers,
  };
}

export function seedTypedDocs(
  wsId: string,
  collections: {
    subGroups?: SubGroup[];
    funds?: Fund[];
    fundPermissions?: FundPermission[];
    transactions?: LedgerTransaction[];
    contributionRequests?: ContributionRequest[];
  },
): void {
  for (const sg of collections.subGroups ?? []) {
    putStoredDoc(`workspaces/${wsId}/sub_groups/${sg.id}`, sg);
  }
  for (const f of collections.funds ?? []) {
    putStoredDoc(`workspaces/${wsId}/funds/${f.id}`, f);
  }
  for (const fp of collections.fundPermissions ?? []) {
    putStoredDoc(`workspaces/${wsId}/fund_permissions/${fp.id}`, fp);
  }
  for (const tx of collections.transactions ?? []) {
    putStoredDoc(`workspaces/${wsId}/transactions/${tx.id}`, tx);
  }
  for (const cr of collections.contributionRequests ?? []) {
    putStoredDoc(`workspaces/${wsId}/contribution_requests/${cr.id}`, cr);
  }
}

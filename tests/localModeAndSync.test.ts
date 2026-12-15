// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
  const cloudDocs = new Map<string, Record<string, unknown>>();
  const mockAuthState = {
    currentUser: null as {
      uid: string;
      email?: string | null;
      displayName?: string | null;
      photoURL?: string | null;
    } | null,
  };
  let autoIdSeq = 0;
  const nextCloudId = () => `cloud_auto_${++autoIdSeq}`;
  return { cloudDocs, mockAuthState, nextCloudId };
});

function cloneDeep<T>(val: T): T {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map((item) => cloneDeep(item)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (v !== undefined) {
      out[k] = cloneDeep(v);
    }
  }
  return out as T;
}

function getNested(obj: Record<string, unknown>, fieldPath: string): unknown {
  const parts = fieldPath.split('.');
  let cur: unknown = obj;
  for (const part of parts) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function setNested(obj: Record<string, unknown>, fieldPath: string, value: unknown): void {
  const parts = fieldPath.split('.');
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (!cur[part] || typeof cur[part] !== 'object' || Array.isArray(cur[part])) {
      cur[part] = {};
    }
    cur = cur[part] as Record<string, unknown>;
  }
  const last = parts[parts.length - 1];
  if (value && typeof value === 'object' && '__mockSentinel' in value) {
    const sentinel = value as
      | { __mockSentinel: 'deleteField' }
      | { __mockSentinel: 'arrayUnion'; items: unknown[] }
      | { __mockSentinel: 'arrayRemove'; items: unknown[] };
    if (sentinel.__mockSentinel === 'deleteField') {
      delete cur[last];
    } else if (sentinel.__mockSentinel === 'arrayUnion') {
      const base = Array.isArray(cur[last]) ? [...(cur[last] as unknown[])] : [];
      for (const item of sentinel.items) {
        if (!base.some((x) => JSON.stringify(x) === JSON.stringify(item))) {
          base.push(cloneDeep(item));
        }
      }
      cur[last] = base;
    } else if (sentinel.__mockSentinel === 'arrayRemove') {
      const base = Array.isArray(cur[last]) ? (cur[last] as unknown[]) : [];
      cur[last] = base.filter(
        (x) => !sentinel.items.some((rem) => JSON.stringify(x) === JSON.stringify(rem)),
      );
    }
    return;
  }
  if (value === undefined) {
    delete cur[last];
  } else {
    cur[last] = cloneDeep(value);
  }
}

function applyCloudPatch(
  prev: Record<string, unknown> | undefined,
  patch: Record<string, unknown>,
  merge = true,
): Record<string, unknown> {
  const target = merge && prev ? cloneDeep(prev) : {};
  for (const [k, v] of Object.entries(patch)) {
    if (k.includes('.')) {
      setNested(target, k, v);
    } else {
      setNested(target, k, v);
    }
  }
  return target;
}

type MockRef = { __type: 'doc'; path: string; id: string } | { __type: 'collection'; path: string };
type MockConstraint =
  | { type: 'where'; field: string; op: string; value: unknown }
  | { type: 'orderBy'; field: string; direction: 'asc' | 'desc' }
  | { type: 'limit'; n: number };
type MockQuery = { __type: 'query'; path: string; constraints: MockConstraint[] };

function makeDocRef(base: unknown, ...segments: string[]): MockRef & { __type: 'doc' } {
  let parts: string[] = [];
  if (base && typeof base === 'object' && '__type' in base) {
    const ref = base as MockRef;
    parts = ref.path.split('/').filter(Boolean);
    if (ref.__type === 'collection' && segments.length === 0) {
      parts.push(hoisted.nextCloudId());
    } else {
      parts.push(...segments.flatMap((s) => s.split('/').filter(Boolean)));
    }
  } else {
    parts = segments.flatMap((s) => s.split('/').filter(Boolean));
  }
  const path = parts.join('/');
  return { __type: 'doc', path, id: parts[parts.length - 1] || '' };
}

function makeColRef(base: unknown, ...segments: string[]): MockRef & { __type: 'collection' } {
  let parts: string[] = [];
  if (base && typeof base === 'object' && '__type' in base) {
    const ref = base as MockRef;
    parts = ref.path.split('/').filter(Boolean);
  }
  parts.push(...segments.flatMap((s) => s.split('/').filter(Boolean)));
  return { __type: 'collection', path: parts.join('/') };
}

function runCloudQuery(path: string, constraints: MockConstraint[]) {
  const depth = path.split('/').filter(Boolean).length;
  const prefix = path ? `${path}/` : '';
  let entries: Array<{ id: string; path: string; data: Record<string, unknown> }> = [];
  for (const [docPath, data] of hoisted.cloudDocs.entries()) {
    if (!docPath.startsWith(prefix)) continue;
    const parts = docPath.split('/').filter(Boolean);
    if (parts.length !== depth + 1) continue;
    entries.push({ id: parts[parts.length - 1], path: docPath, data: cloneDeep(data) });
  }
  for (const c of constraints) {
    if (c.type === 'where') {
      entries = entries.filter((e) => {
        const val = getNested(e.data, c.field);
        if (c.op === '==') return val === c.value;
        if (c.op === 'array-contains') return Array.isArray(val) && val.includes(c.value);
        return false;
      });
    }
  }
  for (const c of constraints) {
    if (c.type === 'orderBy') {
      entries.sort((a, b) => {
        const av = getNested(a.data, c.field) as string | number | undefined;
        const bv = getNested(b.data, c.field) as string | number | undefined;
        const cmp =
          typeof av === 'number' && typeof bv === 'number'
            ? av - bv
            : String(av ?? '').localeCompare(String(bv ?? ''));
        return c.direction === 'desc' ? -cmp : cmp;
      });
    }
  }
  for (const c of constraints) {
    if (c.type === 'limit') {
      entries = entries.slice(0, c.n);
    }
  }
  const docs = entries.map((e) => ({
    id: e.id,
    ref: { __type: 'doc' as const, path: e.path, id: e.id },
    exists: () => true as const,
    data: () => cloneDeep(e.data),
    metadata: { fromCache: false, hasPendingWrites: false },
  }));
  return {
    empty: docs.length === 0,
    size: docs.length,
    docs,
    forEach: (cb: (d: (typeof docs)[number]) => void) => docs.forEach(cb),
    metadata: { fromCache: false, hasPendingWrites: false },
  };
}

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({ currentUser: null })),
  GoogleAuthProvider: class {},
  signInWithPopup: vi.fn(),
  signOut: vi.fn(async () => {}),
}));

vi.mock('firebase/firestore', () => ({
  doc: makeDocRef,
  collection: makeColRef,
  where: (field: string, op: string, value: unknown): MockConstraint => ({
    type: 'where',
    field,
    op,
    value,
  }),
  orderBy: (field: string, direction: 'asc' | 'desc' = 'asc'): MockConstraint => ({
    type: 'orderBy',
    field,
    direction,
  }),
  limit: (n: number): MockConstraint => ({ type: 'limit', n }),
  query: (target: MockRef | MockQuery, ...constraints: MockConstraint[]): MockQuery => ({
    __type: 'query',
    path: target.path,
    constraints:
      target.__type === 'query' ? [...target.constraints, ...constraints] : constraints,
  }),
  arrayUnion: (...items: unknown[]) => ({ __mockSentinel: 'arrayUnion', items }),
  arrayRemove: (...items: unknown[]) => ({ __mockSentinel: 'arrayRemove', items }),
  deleteField: () => ({ __mockSentinel: 'deleteField' }),
  getDoc: async (ref: MockRef & { __type: 'doc' }) => {
    const data = hoisted.cloudDocs.get(ref.path);
    return {
      id: ref.id,
      ref,
      exists: () => Boolean(data),
      data: () => (data ? cloneDeep(data) : undefined),
      metadata: { fromCache: false, hasPendingWrites: false },
    };
  },
  getDocs: async (target: (MockRef & { __type: 'collection' }) | MockQuery) => {
    const constraints = target.__type === 'query' ? target.constraints : [];
    return runCloudQuery(target.path, constraints);
  },
  setDoc: async (
    ref: MockRef & { __type: 'doc' },
    data: Record<string, unknown>,
    options?: { merge?: boolean },
  ) => {
    const next = applyCloudPatch(hoisted.cloudDocs.get(ref.path), data, Boolean(options?.merge));
    hoisted.cloudDocs.set(ref.path, next);
  },
  updateDoc: async (ref: MockRef & { __type: 'doc' }, patch: Record<string, unknown>) => {
    const prev = hoisted.cloudDocs.get(ref.path);
    if (!prev) throw new Error(`No document to update at ${ref.path}`);
    hoisted.cloudDocs.set(ref.path, applyCloudPatch(prev, patch, true));
  },
  deleteDoc: async (ref: MockRef & { __type: 'doc' }) => {
    hoisted.cloudDocs.delete(ref.path);
  },
  writeBatch: () => {
    const ops: Array<() => void> = [];
    const batch = {
      set: (
        ref: MockRef & { __type: 'doc' },
        data: Record<string, unknown>,
        options?: { merge?: boolean },
      ) => {
        ops.push(() => {
          hoisted.cloudDocs.set(
            ref.path,
            applyCloudPatch(hoisted.cloudDocs.get(ref.path), data, Boolean(options?.merge)),
          );
        });
        return batch;
      },
      update: (ref: MockRef & { __type: 'doc' }, patch: Record<string, unknown>) => {
        ops.push(() => {
          const prev = hoisted.cloudDocs.get(ref.path);
          if (!prev) throw new Error(`No document to update at ${ref.path}`);
          hoisted.cloudDocs.set(ref.path, applyCloudPatch(prev, patch, true));
        });
        return batch;
      },
      delete: (ref: MockRef & { __type: 'doc' }) => {
        ops.push(() => {
          hoisted.cloudDocs.delete(ref.path);
        });
        return batch;
      },
      commit: async () => {
        for (const fn of ops) fn();
      },
    };
    return batch;
  },
  runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
    const pending: Array<() => void> = [];
    const staged = new Map<string, Record<string, unknown> | null>();
    const tx = {
      get: async (ref: MockRef & { __type: 'doc' }) => {
        const val = staged.has(ref.path)
          ? staged.get(ref.path) ?? undefined
          : hoisted.cloudDocs.get(ref.path);
        return {
          id: ref.id,
          ref,
          exists: () => Boolean(val),
          data: () => (val ? cloneDeep(val) : undefined),
        };
      },
      set: (
        ref: MockRef & { __type: 'doc' },
        data: Record<string, unknown>,
        options?: { merge?: boolean },
      ) => {
        const cur = staged.has(ref.path)
          ? staged.get(ref.path) ?? undefined
          : hoisted.cloudDocs.get(ref.path);
        const next = applyCloudPatch(cur, data, Boolean(options?.merge));
        staged.set(ref.path, next);
        pending.push(() => hoisted.cloudDocs.set(ref.path, next));
        return tx;
      },
      update: (ref: MockRef & { __type: 'doc' }, patch: Record<string, unknown>) => {
        const cur = staged.has(ref.path)
          ? staged.get(ref.path) ?? undefined
          : hoisted.cloudDocs.get(ref.path);
        if (!cur) throw new Error(`Missing doc ${ref.path}`);
        const next = applyCloudPatch(cur, patch, true);
        staged.set(ref.path, next);
        pending.push(() => hoisted.cloudDocs.set(ref.path, next));
        return tx;
      },
      delete: (ref: MockRef & { __type: 'doc' }) => {
        staged.set(ref.path, null);
        pending.push(() => hoisted.cloudDocs.delete(ref.path));
        return tx;
      },
    };
    const res = await fn(tx);
    for (const apply of pending) apply();
    return res;
  },
  onSnapshot: (
    target: MockRef | MockQuery,
    onNext: (snap: unknown) => void,
  ) => {
    queueMicrotask(() => {
      if (target.__type === 'doc') {
        const data = hoisted.cloudDocs.get(target.path);
        onNext({
          id: target.id,
          ref: target,
          exists: () => Boolean(data),
          data: () => (data ? cloneDeep(data) : undefined),
        });
      } else {
        const constraints = target.__type === 'query' ? target.constraints : [];
        onNext(runCloudQuery(target.path, constraints));
      }
    });
    return () => {};
  },
  getFirestore: vi.fn(() => ({})),
  initializeFirestore: vi.fn(() => ({})),
  persistentLocalCache: vi.fn(() => ({})),
  persistentMultipleTabManager: vi.fn(() => ({})),
  persistentSingleTabManager: vi.fn(() => ({})),
  terminate: vi.fn(async () => {}),
  clearIndexedDbPersistence: vi.fn(async () => {}),
  getDocFromServer: vi.fn(async () => ({ exists: () => false, data: () => undefined })),
}));

vi.mock('../src/lib/firebase.ts', async () => {
  const actual = await vi.importActual<typeof import('../src/lib/firebase.ts')>(
    '../src/lib/firebase.ts',
  );
  return {
    ...actual,
    auth: {
      get currentUser() {
        return hoisted.mockAuthState.currentUser;
      },
    },
    db: {},
  };
});

import {
  clearAllLocalDocuments,
  listLocalWorkspaces,
  localArrayRemove,
  localArrayUnion,
  localCollection,
  localDeleteDoc,
  localDeleteField,
  localDoc,
  localGetDoc,
  localGetDocs,
  localLimit,
  localOnSnapshot,
  localOrderBy,
  localQuery,
  localRunTransaction,
  localSetDoc,
  localUpdateDoc,
  localWhere,
  localWriteBatch,
  resetLocalDocumentDbCacheForTests,
} from '../src/lib/localDocumentDb.ts';
import {
  clearAllLocalSyncRecords,
  createLocalAuthUser,
  getLocalSyncedRecords,
  LOCAL_DISPLAY_NAME_KEY,
  LOCAL_MODE_FLAG_KEY,
  LOCAL_SYNCED_MAP_KEY,
  LOCAL_USER_UID,
  setActiveStorageMode,
  setLocalModePreferred,
} from '../src/lib/localMode.ts';
import { purgeClientSessionCaches } from '../src/lib/firebase.ts';
import {
  getValidAccessToken,
  setAccessTokenForTests,
} from '../src/services/receiptBackup/driveAuth.ts';
import {
  listQueuedReceipts,
  putQueuedReceipt,
} from '../src/services/receiptBackup/receiptQueueDb.ts';
import {
  getStoredGroqByokKey,
  setStoredGroqByokKey,
} from '../src/services/aiAssistantService.ts';
import {
  clearAllOfflineData,
  loadWorkspaceSnapshotCache,
  saveWorkspaceSnapshotCache,
} from '../src/core/offlineDb.ts';
import {
  createWorkspace,
  updateUserProfileDetails,
  upsertUserProfile,
} from '../src/services/ledger/userAndWorkspaceService.ts';
import { addWorkspaceMember } from '../src/services/ledger/memberAndSubGroupService.ts';
import { postLedgerTransaction } from '../src/services/ledger/transactionService.ts';
import {
  ensureWorkspaceJoinInvite,
  fetchFullWorkspaceSnapshot,
  publishPublicCycleProjection,
  refreshPublicCycleIfPublished,
  rotateWorkspaceJoinToken,
  updateWorkspaceJoinInvite,
} from '../src/services/ledger/offlineAndSharingService.ts';
import {
  inspectLocalWorkspacesForSync,
  syncLocalWorkspacesToCloud,
} from '../src/services/localSyncService.ts';
import {
  buildGroupReportMessage,
  buildPersonalMemberMessage,
  buildReminderMessage,
} from '../src/core/shareTemplates.ts';
import { SYSTEM_POOL_ID } from '../src/types/ledger.ts';

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

describe('Local-First Mode & Cloud Sync Migration', () => {
  beforeEach(async () => {
    hoisted.cloudDocs.clear();
    hoisted.mockAuthState.currentUser = null;
    localStorage.clear();
    setActiveStorageMode('cloud');
    setLocalModePreferred(false);
    clearAllLocalSyncRecords();
    await clearAllLocalDocuments();
    await clearAllOfflineData();
    resetLocalDocumentDbCacheForTests();
  });

  afterEach(() => {
    setActiveStorageMode('cloud');
    hoisted.mockAuthState.currentUser = null;
  });

  describe('1. localDocumentDb core CRUD, queries, sentinels, batch, transactions & immutability', () => {
    it('supports set/get/update/delete, where(== & array-contains), orderBy, limit, and sentinels', async () => {
      await localSetDoc(localDoc('items', 'i1'), {
        title: 'B',
        score: 20,
        tags: ['food', 'trip'],
        meta: { removeMe: 'yes', keep: true },
      });
      await localSetDoc(localDoc('items', 'i2'), {
        title: 'A',
        score: 10,
        tags: ['trip'],
        meta: { keep: true },
      });
      await localSetDoc(localDoc('items', 'i3'), {
        title: 'C',
        score: 30,
        tags: ['rent'],
      });

      await localUpdateDoc(localDoc('items', 'i1'), {
        tags: localArrayUnion('hotel', 'food'),
        'meta.removeMe': localDeleteField(),
      });
      await localUpdateDoc(localDoc('items', 'i1'), {
        tags: localArrayRemove('food'),
      });

      const i1Snap = await localGetDoc(localDoc('items', 'i1'));
      expect(i1Snap.exists()).toBe(true);
      expect(i1Snap.data()?.tags).toEqual(['trip', 'hotel']);
      expect((i1Snap.data()?.meta as Record<string, unknown>)?.removeMe).toBeUndefined();
      expect((i1Snap.data()?.meta as Record<string, unknown>)?.keep).toBe(true);

      const qSnap = await localGetDocs(
        localQuery(
          localCollection('items'),
          localWhere('tags', 'array-contains', 'trip'),
          localOrderBy('score', 'desc'),
          localLimit(1),
        ),
      );
      expect(qSnap.size).toBe(1);
      expect(qSnap.docs[0].id).toBe('i1');

      const eqSnap = await localGetDocs(
        localQuery(localCollection('items'), localWhere('title', '==', 'A')),
      );
      expect(eqSnap.docs.map((d) => d.id)).toEqual(['i2']);

      await localDeleteDoc(localDoc('items', 'i3'));
      expect((await localGetDoc(localDoc('items', 'i3'))).exists()).toBe(false);
    });

    it('commits writeBatch atomically and rolls back failed runTransaction calls across cache resets', async () => {
      const batch = localWriteBatch();
      batch.set(localDoc('batch_items', 'b1'), { n: 1 });
      batch.set(localDoc('batch_items', 'b2'), { n: 2 });
      batch.update(localDoc('batch_items', 'b1'), { n: 10 });
      batch.delete(localDoc('batch_items', 'b2'));
      await batch.commit();

      expect((await localGetDoc(localDoc('batch_items', 'b1'))).data()?.n).toBe(10);
      expect((await localGetDoc(localDoc('batch_items', 'b2'))).exists()).toBe(false);

      await expect(
        localRunTransaction(async (tx) => {
          tx.set(localDoc('batch_items', 'b1'), { n: 999 }, { merge: true });
          tx.set(localDoc('batch_items', 'b3'), { n: 3 });
          throw new Error('Abort tx deliberately');
        }),
      ).rejects.toThrow('Abort tx deliberately');

      resetLocalDocumentDbCacheForTests();
      expect((await localGetDoc(localDoc('batch_items', 'b1'))).data()?.n).toBe(10);
      expect((await localGetDoc(localDoc('batch_items', 'b3'))).exists()).toBe(false);
    });

    it('emits initial and subsequent snapshots to localOnSnapshot subscribers', async () => {
      const docEvents: Array<number | undefined> = [];
      const colEvents: number[] = [];

      const unsubDoc = localOnSnapshot(localDoc('live', 'd1'), (snap) => {
        const docSnap = snap as { exists: () => boolean; data: () => Record<string, unknown> | undefined };
        docEvents.push(docSnap.exists() ? (docSnap.data()?.val as number) : undefined);
      });
      const unsubCol = localOnSnapshot(localCollection('live'), (snap) => {
        const qSnap = snap as { size: number };
        colEvents.push(qSnap.size);
      });

      await flushMicrotasks();
      await localSetDoc(localDoc('live', 'd1'), { val: 42 });
      await flushMicrotasks();
      await localUpdateDoc(localDoc('live', 'd1'), { val: 88 });
      await flushMicrotasks();

      expect(docEvents).toEqual([undefined, 42, 88]);
      expect(colEvents[0]).toBe(0);
      expect(colEvents[colEvents.length - 1]).toBe(1);

      unsubDoc();
      unsubCol();
    });

    it('enforces immutability guards on audit_logs and APPROVED/REJECTED transactions while allowing PENDING updates', async () => {
      await localSetDoc(localDoc('workspaces', 'w1', 'audit_logs', 'log1'), { action: 'CREATED' });
      await expect(
        localUpdateDoc(localDoc('workspaces', 'w1', 'audit_logs', 'log1'), { action: 'TAMPER' }),
      ).rejects.toThrow();
      await expect(
        localDeleteDoc(localDoc('workspaces', 'w1', 'audit_logs', 'log1')),
      ).rejects.toThrow();

      await localSetDoc(localDoc('workspaces', 'w1', 'transactions', 'tx_approved'), {
        status: 'APPROVED',
        base_amount: 50000,
      });
      await expect(
        localUpdateDoc(localDoc('workspaces', 'w1', 'transactions', 'tx_approved'), {
          base_amount: 1,
        }),
      ).rejects.toThrow();
      await expect(
        localDeleteDoc(localDoc('workspaces', 'w1', 'transactions', 'tx_approved')),
      ).rejects.toThrow();

      await localSetDoc(localDoc('workspaces', 'w1', 'transactions', 'tx_rejected'), {
        status: 'REJECTED',
        base_amount: 20000,
      });
      await expect(
        localDeleteDoc(localDoc('workspaces', 'w1', 'transactions', 'tx_rejected')),
      ).rejects.toThrow();

      await localSetDoc(localDoc('workspaces', 'w1', 'transactions', 'tx_pending'), {
        status: 'PENDING',
        title: 'Old title',
      });
      await localUpdateDoc(localDoc('workspaces', 'w1', 'transactions', 'tx_pending'), {
        title: 'Updated pending',
      });
      expect(
        (await localGetDoc(localDoc('workspaces', 'w1', 'transactions', 'tx_pending'))).data()?.title,
      ).toBe('Updated pending');
    });
  });

  describe('2. End-to-end Local Mode ledger workflow & reload persistence', () => {
    it('creates profile, workspace, member, and transaction locally and survives cache reset', async () => {
      setActiveStorageMode('local');
      setLocalModePreferred(true);
      const localUser = createLocalAuthUser('vi');

      await upsertUserProfile(localUser, 'vi');
      await updateUserProfileDetails(LOCAL_USER_UID, {
        displayName: 'Minh Thư',
        paymentBankBin: '970436',
        paymentAccountNo: '0123456789',
        paymentAccountName: 'MINH THU',
      });

      const ws = await createWorkspace({
        name: 'Quỹ Du Lịch Đà Lạt',
        mode: 'GROUP',
        baseCurrency: 'VND',
        ownerDisplayName: 'Minh Thư',
        ownerPaymentBankBin: '970436',
        ownerPaymentAccountNo: '0123456789',
        ownerPaymentAccountName: 'MINH THU',
      });

      const snap1 = await fetchFullWorkspaceSnapshot(ws.id);
      const ownerMember = snap1.members.find((m) => m.base_role === 'OWNER')!;
      const cycle = snap1.cycles[0]!;
      const fund = snap1.funds[0]!;
      const account = snap1.accounts[0]!;

      const secondMember = await addWorkspaceMember({
        workspaceId: ws.id,
        displayName: 'Tuấn Anh',
        memberKind: 'VIRTUAL_INDIVIDUAL',
        baseRole: 'MEMBER',
        defaultWeight: 1,
        sponsoredByMemberId: ownerMember.id,
        subGroupId: '',
        actor: ownerMember,
      });

      const tx = await postLedgerTransaction({
        workspace: ws,
        cycle,
        actorMember: ownerMember,
        txType: 'EXPENSE',
        title: 'Tiền thuê homestay',
        notes: 'Thanh toán cọc',
        payerMemberId: SYSTEM_POOL_ID,
        fundId: fund.id,
        paymentAccountId: account.id,
        originalAmount: 1_200_000,
        originalCurrency: 'VND',
        exchangeRate: 1,
        baseAmount: 1_200_000,
        splitMode: 'EQUAL',
        splits: [
          { member_id: ownerMember.id, weight: 1, amount: 600_000 },
          { member_id: secondMember.id, weight: 1, amount: 600_000 },
        ],
        occurredAt: '2026-12-01',
        fundPermissions: [],
      });

      // Simulate full browser reload by wiping in-memory cache of localDocumentDb
      resetLocalDocumentDbCacheForTests();

      const reloadedWorkspaces = await listLocalWorkspaces();
      expect(reloadedWorkspaces).toHaveLength(1);
      expect(reloadedWorkspaces[0].id).toBe(ws.id);
      expect(reloadedWorkspaces[0].owner_uid).toBe(LOCAL_USER_UID);

      const reloadedSnap = await fetchFullWorkspaceSnapshot(ws.id);
      expect(reloadedSnap.members).toHaveLength(2);
      expect(reloadedSnap.transactions).toHaveLength(1);
      expect(reloadedSnap.transactions[0].id).toBe(tx.id);
      expect(reloadedSnap.transactions[0].base_amount).toBe(1_200_000);
      expect(reloadedSnap.auditLogs.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('3. Offline cache & session purge isolation', () => {
    it('preserves local store IDB and localStorage keys across clearAllOfflineData and purgeClientSessionCaches', async () => {
      setActiveStorageMode('local');
      setLocalModePreferred(true);
      await createWorkspace({
        name: 'Quỹ Nội Bộ Máy',
        mode: 'PERSONAL',
        baseCurrency: 'VND',
        ownerDisplayName: 'Local Owner',
      });

      await saveWorkspaceSnapshotCache('ws_cloud_sample', { ok: true });
      setAccessTokenForTests('drive_token_secret');
      await putQueuedReceipt({
        transaction_id: 'tx_queued_1',
        awaiting_transaction: false,
        workspace_id: 'ws_cloud_sample',
        workspace_name: 'Cloud Group',
        owner_uid: 'cloud_uid_1',
        uploader_name: 'Cloud User',
        file_name: 'receipt.jpg',
        mime_type: 'image/jpeg',
        data: new Uint8Array([1, 2, 3]).buffer,
        size: 3,
        sha256: 'abc123',
        occurred_at: '2026-12-01',
        base_amount: 50_000,
        title: 'Lunch',
        tax_code: '',
        invoice_number: '',
        status: 'pending',
        attempts: 0,
        last_error: '',
        next_attempt_at: 0,
        queued_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      });
      setStoredGroqByokKey('gsk_user_byok_secret');
      localStorage.setItem(
        'cairn_drive_backup_v1:cloud_uid_1',
        JSON.stringify({ folderId: 'drv_1', connected: true }),
      );
      localStorage.setItem(`cairn_last_ws_v1:${LOCAL_USER_UID}`, 'ws_local_1');
      localStorage.setItem(`cairn_pinned_ws_v1:${LOCAL_USER_UID}`, JSON.stringify(['ws_local_1']));
      localStorage.setItem(LOCAL_DISPLAY_NAME_KEY, 'Local Owner');
      localStorage.setItem(LOCAL_SYNCED_MAP_KEY, JSON.stringify({ u1: {} }));
      localStorage.setItem('cairn_last_ws_v1:cloud_uid_1', 'ws_cloud_1');
      localStorage.setItem('cairn_pinned_ws_v1:cloud_uid_1', JSON.stringify(['ws_cloud_1']));
      localStorage.setItem('cairn_ws_usage_v1', JSON.stringify({ ws_cloud_1: 5 }));

      expect(getValidAccessToken()).toBe('drive_token_secret');
      expect(await listQueuedReceipts('cloud_uid_1')).toHaveLength(1);
      expect(getStoredGroqByokKey()).toBe('gsk_user_byok_secret');

      await clearAllOfflineData();
      expect(await loadWorkspaceSnapshotCache('ws_cloud_sample')).toBeNull();
      expect(await listLocalWorkspaces()).toHaveLength(1);

      await purgeClientSessionCaches();

      expect(localStorage.getItem(`cairn_last_ws_v1:${LOCAL_USER_UID}`)).toBe('ws_local_1');
      expect(localStorage.getItem(`cairn_pinned_ws_v1:${LOCAL_USER_UID}`)).toBe(
        JSON.stringify(['ws_local_1']),
      );
      expect(localStorage.getItem(LOCAL_MODE_FLAG_KEY)).toBe('true');
      expect(localStorage.getItem(LOCAL_DISPLAY_NAME_KEY)).toBe('Local Owner');
      expect(localStorage.getItem(LOCAL_SYNCED_MAP_KEY)).toBe(JSON.stringify({ u1: {} }));

      expect(getValidAccessToken()).toBeNull();
      expect(await listQueuedReceipts('cloud_uid_1')).toEqual([]);
      expect(getStoredGroqByokKey()).toBe('');
      expect(localStorage.getItem('cairn_drive_backup_v1:cloud_uid_1')).toBeNull();
      expect(localStorage.getItem('cairn_last_ws_v1:cloud_uid_1')).toBeNull();
      expect(localStorage.getItem('cairn_pinned_ws_v1:cloud_uid_1')).toBeNull();
      expect(localStorage.getItem('cairn_ws_usage_v1')).toBeNull();
    });
  });

  describe('4. Cloud-only sharing & invite service guards in Local Mode', () => {
    it('blocks cloud sharing/invite mutations and makes refreshPublicCycleIfPublished no-op false', async () => {
      setActiveStorageMode('local');
      const ws = await createWorkspace({
        name: 'Local Only Group',
        mode: 'GROUP',
        baseCurrency: 'VND',
        ownerDisplayName: 'Owner',
      });
      const snap = await fetchFullWorkspaceSnapshot(ws.id);
      const owner = snap.members[0]!;
      const cycle = snap.cycles[0]!;

      await expect(
        publishPublicCycleProjection({
          workspace: ws,
          cycle,
          members: snap.members,
          accounts: snap.accounts,
          transactions: snap.transactions,
        }),
      ).rejects.toThrow();

      await expect(
        ensureWorkspaceJoinInvite({
          workspace: ws,
          activeMemberCount: snap.members.length,
          actor: owner,
        }),
      ).rejects.toThrow();

      await expect(
        updateWorkspaceJoinInvite({
          joinToken: 'join_tok_123456',
          isActive: false,
        }),
      ).rejects.toThrow();

      await expect(
        rotateWorkspaceJoinToken({
          workspace: ws,
          oldToken: 'join_tok_123456',
          defaultRole: 'MEMBER',
          activeMemberCount: snap.members.length,
          actor: owner,
        }),
      ).rejects.toThrow();

      const refreshed = await refreshPublicCycleIfPublished({
        workspace: ws,
        cycle,
        members: snap.members,
        accounts: snap.accounts,
        transactions: snap.transactions,
      });
      expect(refreshed).toBe(false);
    });
  });

  describe('5. Cloud Sync migration (localSyncService)', () => {
    async function seedOneLocalFund(name: string, expenseAmount: number) {
      setActiveStorageMode('local');
      const localUser = createLocalAuthUser('vi');
      await upsertUserProfile(localUser, 'vi');
      await updateUserProfileDetails(LOCAL_USER_UID, {
        displayName: 'Local Chủ Quỹ',
        paymentBankBin: '970436',
        paymentAccountNo: '8888999900',
        paymentAccountName: 'LOCAL CHU QUY',
      });
      const ws = await createWorkspace({
        name,
        mode: 'GROUP',
        baseCurrency: 'VND',
        ownerDisplayName: 'Local Chủ Quỹ',
      });
      const snap = await fetchFullWorkspaceSnapshot(ws.id);
      const owner = snap.members[0]!;
      const guest = await addWorkspaceMember({
        workspaceId: ws.id,
        displayName: 'Thành viên B',
        memberKind: 'VIRTUAL_INDIVIDUAL',
        baseRole: 'MEMBER',
        defaultWeight: 1,
        sponsoredByMemberId: owner.id,
        subGroupId: '',
        actor: owner,
      });
      if (expenseAmount > 0) {
        const half = Math.floor(expenseAmount / 2);
        await postLedgerTransaction({
          workspace: ws,
          cycle: snap.cycles[0]!,
          actorMember: owner,
          txType: 'EXPENSE',
          title: 'Chi tiêu thử nghiệm',
          payerMemberId: SYSTEM_POOL_ID,
          fundId: snap.funds[0]!.id,
          paymentAccountId: snap.accounts[0]!.id,
          originalAmount: expenseAmount,
          originalCurrency: 'VND',
          exchangeRate: 1,
          baseAmount: expenseAmount,
          splitMode: 'EQUAL',
          splits: [
            { member_id: owner.id, weight: 1, amount: half },
            { member_id: guest.id, weight: 1, amount: expenseAmount - half },
          ],
          occurredAt: '2026-12-02',
          fundPermissions: [],
        });
      }
      return ws;
    }

    it('inspects local funds, migrates cleanly with bank carryover & zero local_device_user leaks, and supports keeping or deleting local copies', async () => {
      const localWs = await seedOneLocalFund('Quỹ Đồng Bộ Cloud', 400_000);

      // Sign in to Cloud Mode
      setActiveStorageMode('cloud');
      const cloudUid = 'cloud_uid_1';
      hoisted.mockAuthState.currentUser = {
        uid: cloudUid,
        email: 'cloud@example.com',
        displayName: 'Cloud Owner',
        photoURL: null,
      };
      await upsertUserProfile(
        {
          uid: cloudUid,
          email: 'cloud@example.com',
          displayName: 'Cloud Owner',
        },
        'vi',
      );

      const candidatesBefore = await inspectLocalWorkspacesForSync(cloudUid);
      expect(candidatesBefore).toHaveLength(1);
      expect(candidatesBefore[0].localWorkspaceId).toBe(localWs.id);
      expect(candidatesBefore[0].memberCount).toBe(2);
      expect(candidatesBefore[0].transactionCount).toBe(1);
      expect(candidatesBefore[0].totalExpenseAmount).toBe(400_000);
      expect(candidatesBefore[0].alreadySyncedRecord).toBeUndefined();

      // Sync with removeLocalAfterSync: false
      const resKeep = await syncLocalWorkspacesToCloud({
        cloudUid,
        cloudEmail: 'cloud@example.com',
        cloudDisplayName: 'Cloud Owner',
        cloudProfile: null,
        workspaceIds: [localWs.id],
        removeLocalAfterSync: false,
      });

      expect(resKeep.failed).toEqual([]);
      expect(resKeep.synced).toHaveLength(1);
      expect(resKeep.profileBankCarriedOver).toBe(true);

      const cloudWsId = resKeep.synced[0].cloudWorkspaceId;
      expect(cloudWsId).not.toBe(localWs.id);
      const cloudWsDoc = hoisted.cloudDocs.get(`workspaces/${cloudWsId}`);
      expect(cloudWsDoc).toBeTruthy();
      expect(cloudWsDoc?.owner_uid).toBe(cloudUid);

      const cloudProfileDoc = hoisted.cloudDocs.get(`users/${cloudUid}`);
      expect(cloudProfileDoc?.payment_account_no).toBe('8888999900');

      // Assert zero local_device_user leaks anywhere in migrated cloud documents
      for (const [docPath, data] of hoisted.cloudDocs.entries()) {
        expect(JSON.stringify(data), `Cloud doc ${docPath} leaked LOCAL_USER_UID`).not.toContain(
          LOCAL_USER_UID,
        );
      }

      // Local copy kept & marked as synced
      const candidatesAfterKeep = await inspectLocalWorkspacesForSync(cloudUid);
      expect(candidatesAfterKeep).toHaveLength(1);
      expect(candidatesAfterKeep[0].alreadySyncedRecord?.cloudWorkspaceId).toBe(cloudWsId);

      // Sync again with removeLocalAfterSync: true -> deletes local workspace & sync record
      const resDelete = await syncLocalWorkspacesToCloud({
        cloudUid,
        cloudEmail: 'cloud@example.com',
        cloudDisplayName: 'Cloud Owner',
        workspaceIds: [localWs.id],
        removeLocalAfterSync: true,
      });
      expect(resDelete.synced).toHaveLength(1);
      expect(resDelete.failed).toEqual([]);
      expect(await listLocalWorkspaces()).toEqual([]);
      expect(getLocalSyncedRecords(cloudUid)[localWs.id]).toBeUndefined();
    });

    it('handles partial failures gracefully without aborting remaining local funds', async () => {
      const validWs = await seedOneLocalFund('Quỹ Hợp Lệ', 100_000);

      setActiveStorageMode('cloud');
      hoisted.mockAuthState.currentUser = {
        uid: 'cloud_uid_2',
        email: 'c2@example.com',
        displayName: 'Cloud 2',
      };
      await upsertUserProfile(
        {
          uid: 'cloud_uid_2',
          email: 'c2@example.com',
          displayName: 'Cloud 2',
        },
        'vi',
      );

      const res = await syncLocalWorkspacesToCloud({
        cloudUid: 'cloud_uid_2',
        cloudEmail: 'c2@example.com',
        cloudDisplayName: 'Cloud 2',
        workspaceIds: ['non_existent_ws', validWs.id],
        removeLocalAfterSync: false,
      });

      expect(res.failed).toHaveLength(1);
      expect(res.failed[0].localWorkspaceId).toBe('non_existent_ws');
      expect(res.synced).toHaveLength(1);
      expect(res.synced[0].localWorkspaceId).toBe(validWs.id);
    });
  });

  describe('6. shareTemplates empty public/personal URL handling', () => {
    const sampleMembers = [
      {
        member_id: 'm1',
        display_name: 'An Nguyễn',
        contributions_paid: 500_000,
        p2p_paid: 0,
        expense_shares: 700_000,
        net_position: -200_000,
        reference_code: 'FH-AN',
        claim_token: 'claim123',
        member_kind: 'VIRTUAL_INDIVIDUAL',
      },
    ];
    const bank = {
      bankName: 'Vietcombank',
      accountNumber: '1010101010',
      accountHolder: 'QUY CHUNG',
    };

    it('omits publicUrl and personalUrl sections when empty string is passed (Local Mode)', () => {
      const groupMsg = buildGroupReportMessage({
        workspaceName: 'Quỹ Test',
        cycleName: 'Tháng 12',
        cycleCode: '2026-12',
        cycleStatus: 'OPEN',
        currency: 'VND',
        poolBalance: 500_000,
        totalContributions: 500_000,
        totalExpenses: 700_000,
        members: sampleMembers,
        transfers: [],
        bank,
        publicUrl: '',
        lang: 'vi',
      });
      expect(groupMsg).toContain('Quỹ Test'.toUpperCase());
      expect(groupMsg).toContain('1010101010');
      expect(groupMsg).not.toContain('Xem sao kê chi tiết');
      expect(groupMsg).not.toContain('/p/');

      const reminderMsg = buildReminderMessage({
        workspaceName: 'Quỹ Test',
        cycleName: 'Tháng 12',
        cycleStatus: 'OPEN',
        currency: 'VND',
        members: sampleMembers,
        bank,
        publicUrl: '',
        lang: 'en',
      });
      expect(reminderMsg).toContain('An Nguyễn');
      expect(reminderMsg).not.toContain('Open link');
      expect(reminderMsg).not.toContain('/p/');

      const personalMsg = buildPersonalMemberMessage({
        workspaceName: 'Quỹ Test',
        cycleName: 'Tháng 12',
        cycleStatus: 'OPEN',
        currency: 'VND',
        member: sampleMembers[0],
        bank,
        personalUrl: '',
        lang: 'vi',
      });
      expect(personalMsg).toContain('Cần đóng thêm');
      expect(personalMsg).toContain('FH-AN');
      expect(personalMsg).not.toContain('Nhận tài khoản');
      expect(personalMsg).not.toContain('/p/');
    });

    it('includes publicUrl and personalUrl when provided (Cloud Mode)', () => {
      const groupWithUrl = buildGroupReportMessage({
        workspaceName: 'Quỹ Cloud',
        cycleName: 'Kỳ 1',
        cycleCode: 'C1',
        cycleStatus: 'OPEN',
        currency: 'VND',
        poolBalance: 0,
        totalContributions: 0,
        totalExpenses: 0,
        members: sampleMembers,
        transfers: [],
        publicUrl: 'https://example.com/p/tok_abc',
        lang: 'vi',
      });
      expect(groupWithUrl).toContain('https://example.com/p/tok_abc');

      const personalWithUrl = buildPersonalMemberMessage({
        workspaceName: 'Quỹ Cloud',
        cycleName: 'Kỳ 1',
        cycleStatus: 'OPEN',
        currency: 'VND',
        member: sampleMembers[0],
        personalUrl: 'https://example.com/p/tok_abc#m=claim123',
        lang: 'vi',
      });
      expect(personalWithUrl).toContain('https://example.com/p/tok_abc#m=claim123');
      expect(personalWithUrl).toContain('Nhận tài khoản');
    });
  });
});

import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase.ts';
import {
  AuditLog,
  BaseRole,
  BillingMode,
  ContributionKind,
  ContributionRequest,
  Cycle,
  CycleSummarySnapshot,
  ExportBundle,
  Fund,
  FundPermission,
  FundRole,
  Lang,
  LedgerTransaction,
  MemberKind,
  OfflineQueuedTx,
  OverdueDebt,
  PaymentAccount,
  PublicBundleHash,
  PublicCycleProjection,
  RecurringCadence,
  RecurringRule,
  RecurringRuleKind,
  RolloverMode,
  SettlementAlgorithm,
  SettlementItem,
  SettlementMode,
  SplitMode,
  SubGroup,
  SubGroupKind,
  SyncQuarantine,
  SYSTEM_POOL_ID,
  TransactionSplit,
  TxType,
  UnmatchedIncoming,
  UserProfile,
  WebhookProvider,
  Workspace,
  WorkspaceInvite,
  WorkspaceMember,
  WorkspaceMode,
} from '../types/ledger.ts';
import {
  calculateSplits,
  computeCycleFundAndAccountDeltas,
  computeCycleMetrics,
  computeNextRunDate,
  computeSettlementPlan,
  generateId,
  generateToken,
  maskMemberName,
} from '../core/ledgerMath.ts';
import { findBankByBin } from '../core/vietqr.ts';
import { removeOfflineTx } from '../core/offlineDb.ts';

function nowIso(): string {
  return new Date().toISOString();
}

function requireUid(): string {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Chưa đăng nhập tài khoản.');
  return uid;
}

export async function hashClaimToken(token: string): Promise<string> {
  const clean = token.trim();
  if (!clean) return '';
  const encoded = new TextEncoder().encode(clean);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function upsertUserProfile(user: {
  uid: string;
  email: string | null;
  displayName: string | null;
}, preferredLang: Lang = 'vi'): Promise<UserProfile> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const now = nowIso();
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const existing = snap.data() as UserProfile;
      const nextEmail = (user.email || existing.email || '').slice(0, 200);
      const nextDisplayName = (existing.display_name || user.displayName || 'Thành viên').slice(0, 120);
      // Skip redundant Firestore write on reload if profile fields are already up to date
      if (existing.email === nextEmail && existing.display_name === nextDisplayName) {
        return existing;
      }
      const updated: UserProfile = {
        ...existing,
        email: nextEmail,
        display_name: nextDisplayName,
        updated_at: now,
      };
      await updateDoc(ref, {
        email: updated.email,
        display_name: updated.display_name,
        updated_at: updated.updated_at,
      });
      return updated;
    }
    const profile: UserProfile = {
      uid: user.uid,
      email: (user.email || 'user@example.com').slice(0, 200),
      display_name: (user.displayName || user.email?.split('@')[0] || 'Thành viên').slice(0, 120),
      preferred_lang: preferredLang,
      created_at: now,
      updated_at: now,
    };
    await setDoc(ref, profile);
    return profile;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateUserLang(uid: string, lang: Lang): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      preferred_lang: lang,
      updated_at: nowIso(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateUserDisplayName(uid: string, displayName: string): Promise<string> {
  const clean = displayName.trim().slice(0, 120);
  if (!clean) throw new Error('Tên hiển thị không được để trống.');
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      display_name: clean,
      updated_at: nowIso(),
    });
    return clean;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateUserProfileDetails(
  uid: string,
  params: {
    displayName: string;
    paymentBankBin: string;
    paymentAccountNo: string;
    paymentAccountName: string;
  },
): Promise<{
  display_name: string;
  payment_bank_bin: string;
  payment_account_no: string;
  payment_account_name: string;
  updated_at: string;
}> {
  const cleanName = params.displayName.trim().slice(0, 120);
  if (!cleanName) throw new Error('Tên hiển thị không được để trống.');
  const cleanBin = params.paymentBankBin.trim().slice(0, 16);
  const cleanNo = params.paymentAccountNo.trim().slice(0, 32);
  const cleanAccName = params.paymentAccountName.trim().toUpperCase().slice(0, 120);
  const updatedAt = nowIso();
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      display_name: cleanName,
      payment_bank_bin: cleanBin,
      payment_account_no: cleanNo,
      payment_account_name: cleanAccName,
      updated_at: updatedAt,
    });
    return {
      display_name: cleanName,
      payment_bank_bin: cleanBin,
      payment_account_no: cleanNo,
      payment_account_name: cleanAccName,
      updated_at: updatedAt,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function syncUserProfileToWorkspaces(params: {
  uid: string;
  workspaces: Workspace[];
  displayName?: string;
  paymentBankBin: string;
  paymentAccountNo: string;
  paymentAccountName: string;
  skipWorkspaceId?: string;
}): Promise<number> {
  const cleanBin = params.paymentBankBin.trim().slice(0, 16);
  const cleanNo = params.paymentAccountNo.trim().slice(0, 32);
  const cleanAccName = params.paymentAccountName.trim().toUpperCase().slice(0, 120);
  const cleanName = params.displayName?.trim().slice(0, 120);

  const targets = params.workspaces.filter((w) => w.id !== params.skipWorkspaceId);
  let updatedCount = 0;
  const BATCH_SIZE = 5;

  for (let i = 0; i < targets.length; i += BATCH_SIZE) {
    const slice = targets.slice(i, i + BATCH_SIZE);
    await Promise.allSettled(
      slice.map(async (ws) => {
        const q = query(
          collection(db, 'workspaces', ws.id, 'members'),
          where('workspace_id', '==', ws.id),
        );
        const snap = await getDocs(q);
        for (const memberDoc of snap.docs) {
          const m = memberDoc.data() as WorkspaceMember;
          if (m.user_id !== params.uid || m.status !== 'ACTIVE') continue;
          const nextName = cleanName || m.display_name;
          if (
            m.display_name === nextName &&
            (m.payment_bank_bin || '') === cleanBin &&
            (m.payment_account_no || '') === cleanNo &&
            (m.payment_account_name || '') === cleanAccName
          ) {
            continue;
          }
          await updateDoc(memberDoc.ref, {
            display_name: nextName,
            payment_bank_bin: cleanBin,
            payment_account_no: cleanNo,
            payment_account_name: cleanAccName,
          });
          updatedCount += 1;
        }
      }),
    );
  }
  return updatedCount;
}

export function subscribeUserWorkspaces(
  uid: string,
  onData: (workspaces: Workspace[]) => void,
  onError: (err: Error) => void,
  email?: string,
) {
  const byUid = new Map<string, Workspace>();
  const byEmail = new Map<string, Workspace>();

  const cleanEmail = (email || '').trim().toLowerCase();
  let emitTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const flushEmit = () => {
    emitTimer = null;
    if (disposed) return;
    const merged = new Map<string, Workspace>([...byEmail, ...byUid]);
    const list = Array.from(merged.values())
      .filter((w) => {
        // Hide funds migrated on behalf of others from the migrator's own dashboard
        if (
          w.migrated_pending_claim &&
          w.owner_uid === uid &&
          !(cleanEmail && (w.member_emails || []).includes(cleanEmail))
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    onData(list);
  };

  const scheduleEmit = () => {
    if (emitTimer) return;
    emitTimer = setTimeout(flushEmit, 16);
  };

  const unsubs: Array<() => void> = [];

  const qUid = query(collection(db, 'workspaces'), where('member_uids', 'array-contains', uid));
  unsubs.push(
    onSnapshot(
      qUid,
      (snap) => {
        byUid.clear();
        for (const d of snap.docs) {
          const w = d.data() as Workspace;
          byUid.set(w.id, w);
        }
        scheduleEmit();
      },
      (error) => {
        if (disposed || !auth.currentUser) return;
        try {
          handleFirestoreError(error, OperationType.LIST, 'workspaces');
        } catch (wrapped) {
          onError(wrapped as Error);
        }
      },
    ),
  );

  if (cleanEmail) {
    const qEmail = query(collection(db, 'workspaces'), where('member_emails', 'array-contains', cleanEmail));
    unsubs.push(
      onSnapshot(
        qEmail,
        (snap) => {
          byEmail.clear();
          for (const d of snap.docs) {
            const w = d.data() as Workspace;
            byEmail.set(w.id, w);
          }
          scheduleEmit();
        },
        () => {
          // Non-fatal if rule/index not yet deployed
        },
      ),
    );
  }

  return () => {
    disposed = true;
    if (emitTimer) clearTimeout(emitTimer);
    for (const u of unsubs) u();
  };
}

/** Auto-link a signed-in user's current Firebase UID to a workspace matched by verified email. */
export async function claimWorkspaceByEmail(
  workspaceId: string,
  uid: string,
  email: string,
): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !uid) return;
  try {
    const memSnap = await getDocs(
      query(collection(db, 'workspaces', workspaceId, 'members'), where('workspace_id', '==', workspaceId)),
    );
    let claimedMember: WorkspaceMember | undefined;
    for (const mDoc of memSnap.docs) {
      const m = mDoc.data() as WorkspaceMember;
      if (m.status !== 'ACTIVE') continue;
      if ((m.email || '').trim().toLowerCase() !== cleanEmail) continue;
      if (!claimedMember || m.base_role === 'OWNER') {
        claimedMember = m;
      }
      if (m.user_id !== uid) {
        await updateDoc(mDoc.ref, {
          user_id: uid,
          member_kind: 'REAL',
          claim_token: '',
        });
      }
    }

    const wsRef = doc(db, 'workspaces', workspaceId);
    const wsSnap = await getDoc(wsRef);
    if (!wsSnap.exists()) return;
    const ws = wsSnap.data() as Workspace;

    if (!claimedMember) return;

    const patch: Record<string, unknown> = {
      member_uids: arrayUnion(uid),
      last_claimed_member_id: claimedMember.id,
      [`member_roles.${uid}`]: claimedMember.base_role,
      updated_at: nowIso(),
    };
    if (ws.migrated_pending_claim && claimedMember.base_role === 'OWNER') {
      patch.owner_uid = uid;
      patch.migrated_pending_claim = false;
    }
    await updateDoc(wsRef, patch);
  } catch {
    // Non-fatal background claim
  }
}

export interface WorkspaceHydratedData {
  subGroups: SubGroup[];
  members: WorkspaceMember[];
  funds: Fund[];
  fundPermissions: FundPermission[];
  accounts: PaymentAccount[];
  cycles: Cycle[];
  transactions: LedgerTransaction[];
  recurringRules: RecurringRule[];
  contributionRequests: ContributionRequest[];
  unmatchedIncoming: UnmatchedIncoming[];
  settlementItems: SettlementItem[];
  overdueDebts: OverdueDebt[];
  syncQuarantine: SyncQuarantine[];
  auditLogs: AuditLog[];
  exportBundles: ExportBundle[];
}

export interface WorkspaceSubscriptionOptions {
  /** Attach secondary collections immediately (e.g. when landing directly on Funds/Members/Settlement). */
  eagerSecondary?: boolean;
  /** Fired once all Tier-1 critical collections have delivered their initial snapshot (cache or server). */
  onCoreReady?: () => void;
  /** Fired once if Firestore denies access to this workspace (e.g. removed membership or stale workspace). */
  onPermissionDenied?: () => void;
}

function isFirestorePermissionDenied(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code || '';
  const msg = error instanceof Error ? error.message : String(error || '');
  return code === 'permission-denied' || /permission[-_ ]denied|missing or insufficient permissions/i.test(msg);
}

/**
 * Admin-only subscription to virtual member claim_token secrets stored in
 * /workspaces/{workspaceId}/member_secrets/{memberId}.
 * Silently no-ops on permission-denied for non-admin roles.
 */
export function subscribeWorkspaceMemberSecrets(
  workspaceId: string,
  onUpdate: (secrets: Record<string, string>) => void,
): () => void {
  let disposed = false;
  const q = query(
    collection(db, 'workspaces', workspaceId, 'member_secrets'),
    where('workspace_id', '==', workspaceId),
  );
  const unsub = onSnapshot(
    q,
    (snap) => {
      if (disposed) return;
      const map: Record<string, string> = {};
      for (const d of snap.docs) {
        const data = d.data() as { id?: string; claim_token?: string };
        const id = data.id || d.id;
        if (typeof data.claim_token === 'string' && data.claim_token) {
          map[id] = data.claim_token;
        }
      }
      onUpdate(map);
    },
    () => {
      // Non-fatal: non-admin members are intentionally denied read access to member_secrets
      if (!disposed) onUpdate({});
    },
  );
  return () => {
    disposed = true;
    unsub();
  };
}

/**
 * One-time silent background migration for legacy workspaces created before member_secrets:
 * atomically moves plaintext `claim_token` from `/members/{id}` into admin-only
 * `/member_secrets/{id}` and clears `members/{id}.claim_token = ''` (preserving the exact
 * token value so existing magic links remain 100% valid).
 * Idempotent & non-fatal (silently no-ops if rules are not yet deployed or caller is non-admin).
 */
export async function migrateLegacyMemberSecrets(
  workspaceId: string,
  rawMembers: WorkspaceMember[],
  existingSecretIds: Iterable<string> = [],
): Promise<number> {
  const candidates = rawMembers.filter((m) => (m.claim_token || '').trim().length > 0);
  if (candidates.length === 0) return 0;

  const existingSet = new Set(existingSecretIds);
  const now = nowIso();
  const CHUNK_SIZE = 200; // Up to 2 ops per member (400 <= 500 Firestore batch limit)
  let migrated = 0;

  try {
    for (let i = 0; i < candidates.length; i += CHUNK_SIZE) {
      const slice = candidates.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const m of slice) {
        const cleanToken = (m.claim_token || '').trim();
        const isActiveVirtual =
          m.status === 'ACTIVE' &&
          m.member_kind !== 'REAL' &&
          !m.user_id &&
          /^[a-zA-Z0-9_-]{12,128}$/.test(cleanToken);

        if (isActiveVirtual && !existingSet.has(m.id)) {
          batch.set(doc(db, 'workspaces', workspaceId, 'member_secrets', m.id), {
            id: m.id,
            workspace_id: workspaceId,
            claim_token: cleanToken,
            created_at: m.created_at || now,
          });
        }
        batch.update(doc(db, 'workspaces', workspaceId, 'members', m.id), {
          claim_token: '',
        });
        migrated += 1;
      }
      await batch.commit();
    }
    return migrated;
  } catch {
    // Non-fatal: will retry on next admin session once updated Firestore rules are live
    return 0;
  }
}

export function subscribeWorkspaceData(
  workspaceId: string,
  onUpdate: (partial: Partial<WorkspaceHydratedData>) => void,
  onError: (err: Error) => void,
  options?: WorkspaceSubscriptionOptions,
): () => void {
  const unsubs: Array<() => void> = [];
  let disposed = false;
  let permissionDeniedHandled = false;
  let pendingPatch: Partial<WorkspaceHydratedData> = {};
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  const disposeAll = () => {
    if (disposed) return;
    disposed = true;
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    const toClose = unsubs.splice(0, unsubs.length);
    for (const u of toClose) {
      try {
        u();
      } catch {
        // Ignore teardown errors
      }
    }
  };

  // Only the 4 lightweight structural collections required across all workspace modes & views.
  // Transactions are cycle-scoped; group/audit/recurring/offline collections are lazy-loaded by tab & mode.
  const CORE_KEYS: ReadonlyArray<keyof WorkspaceHydratedData> = [
    'cycles',
    'members',
    'funds',
    'accounts',
  ];
  const coreSeen = new Set<keyof WorkspaceHydratedData>();
  let coreReadyFired = false;

  const flushBatch = () => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (disposed) return;
    if (Object.keys(pendingPatch).length > 0) {
      const batch = pendingPatch;
      pendingPatch = {};
      onUpdate(batch);
    }
  };

  const scheduleFlush = (delayMs = 20) => {
    if (flushTimer) return;
    flushTimer = setTimeout(flushBatch, delayMs);
  };

  const sub = <T>(
    subName: string,
    key: keyof WorkspaceHydratedData,
    sortFn?: (a: T, b: T) => number,
  ) => {
    if (disposed) return;
    const path = `workspaces/${workspaceId}/${subName}`;
    const q = query(collection(db, 'workspaces', workspaceId, subName), where('workspace_id', '==', workspaceId));
    const unsub = onSnapshot(
      q,
      (snap) => {
        if (disposed) return;
        const items = snap.docs.map((d) => d.data() as T);
        if (sortFn) items.sort(sortFn);
        pendingPatch[key] = items as never;

        if (!coreReadyFired) {
          coreSeen.add(key);
          if (coreSeen.size >= CORE_KEYS.length) {
            coreReadyFired = true;
            flushBatch();
            options?.onCoreReady?.();
            return;
          }
        }
        scheduleFlush(coreReadyFired ? 16 : 30);
      },
      (error) => {
        if (disposed || !auth.currentUser) return;
        if (isFirestorePermissionDenied(error)) {
          disposeAll();
          if (!permissionDeniedHandled) {
            permissionDeniedHandled = true;
            if (options?.onPermissionDenied) {
              options.onPermissionDenied();
            } else {
              try {
                handleFirestoreError(error, OperationType.LIST, path);
              } catch (wrapped) {
                onError(wrapped as Error);
              }
            }
          }
          return;
        }
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (wrapped) {
          onError(wrapped as Error);
        }
      },
    );
    if (disposed) {
      unsub();
    } else {
      unsubs.push(unsub);
    }
  };

  sub<Cycle>('cycles', 'cycles', (a, b) => b.created_at.localeCompare(a.created_at));
  sub<WorkspaceMember>('members', 'members', (a, b) => a.created_at.localeCompare(b.created_at));
  sub<Fund>('funds', 'funds', (a, b) => a.created_at.localeCompare(b.created_at));
  sub<PaymentAccount>('payment_accounts', 'accounts', (a, b) => a.created_at.localeCompare(b.created_at));

  return disposeAll;
}

export type OptionalWorkspaceCollectionKey =
  | 'contributionRequests'
  | 'subGroups'
  | 'fundPermissions'
  | 'unmatchedIncoming'
  | 'settlementItems'
  | 'overdueDebts'
  | 'syncQuarantine'
  | 'recurringRules'
  | 'auditData';

/**
 * Subscribe to a single optional workspace collection on demand (key-diffed by App.tsx
 * so switching tabs never tears down collections still needed by the destination tab,
 * and PERSONAL workspaces never subscribe to group-only collections).
 */
export function subscribeOptionalWorkspaceCollection(
  workspaceId: string,
  key: OptionalWorkspaceCollectionKey,
  onUpdate: (partial: Partial<WorkspaceHydratedData>) => void,
  onError: (err: Error) => void,
  onPermissionDenied?: () => void,
): () => void {
  if (key === 'recurringRules') {
    return subscribeWorkspaceRecurringRules(workspaceId, onUpdate, onError, onPermissionDenied);
  }
  if (key === 'auditData') {
    return subscribeWorkspaceAuditData(workspaceId, onUpdate, onError, onPermissionDenied);
  }

  const configMap: Record<
    Exclude<OptionalWorkspaceCollectionKey, 'recurringRules' | 'auditData'>,
    { subName: string; sortFn: (a: any, b: any) => number }
  > = {
    contributionRequests: {
      subName: 'contribution_requests',
      sortFn: (a: ContributionRequest, b: ContributionRequest) => b.created_at.localeCompare(a.created_at),
    },
    subGroups: {
      subName: 'sub_groups',
      sortFn: (a: SubGroup, b: SubGroup) => a.name.localeCompare(b.name),
    },
    fundPermissions: {
      subName: 'fund_permissions',
      sortFn: (a: FundPermission, b: FundPermission) => a.created_at.localeCompare(b.created_at),
    },
    unmatchedIncoming: {
      subName: 'unmatched_incoming',
      sortFn: (a: UnmatchedIncoming, b: UnmatchedIncoming) => b.created_at.localeCompare(a.created_at),
    },
    settlementItems: {
      subName: 'settlement_items',
      sortFn: (a: SettlementItem, b: SettlementItem) => b.created_at.localeCompare(a.created_at),
    },
    overdueDebts: {
      subName: 'overdue_debts',
      sortFn: (a: OverdueDebt, b: OverdueDebt) => b.created_at.localeCompare(a.created_at),
    },
    syncQuarantine: {
      subName: 'sync_quarantine',
      sortFn: (a: SyncQuarantine, b: SyncQuarantine) => b.created_at.localeCompare(a.created_at),
    },
  };

  const cfg = configMap[key];
  let disposed = false;
  const path = `workspaces/${workspaceId}/${cfg.subName}`;
  const q = query(collection(db, 'workspaces', workspaceId, cfg.subName), where('workspace_id', '==', workspaceId));
  const unsub = onSnapshot(
    q,
    (snap) => {
      if (disposed) return;
      const items = snap.docs.map((d) => d.data());
      items.sort(cfg.sortFn);
      onUpdate({ [key]: items } as Partial<WorkspaceHydratedData>);
    },
    (error) => {
      if (disposed || !auth.currentUser) return;
      if (isFirestorePermissionDenied(error) && onPermissionDenied) {
        disposed = true;
        unsub();
        onPermissionDenied();
        return;
      }
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    },
  );
  return () => {
    disposed = true;
    unsub();
  };
}

const cycleTxMemoryCache = new Map<string, LedgerTransaction[]>();
const cycleTxClosedImmutableCache = new Map<string, LedgerTransaction[]>();

export function getCachedCycleTransactions(
  workspaceId: string,
  cycleId: string,
): LedgerTransaction[] | undefined {
  const key = `${workspaceId}:${cycleId}`;
  return cycleTxClosedImmutableCache.get(key) ?? cycleTxMemoryCache.get(key);
}

export function clearCycleTransactionsCache(workspaceId?: string): void {
  if (!workspaceId) {
    cycleTxMemoryCache.clear();
    cycleTxClosedImmutableCache.clear();
    return;
  }
  const prefix = `${workspaceId}:`;
  for (const k of Array.from(cycleTxMemoryCache.keys())) {
    if (k.startsWith(prefix)) cycleTxMemoryCache.delete(k);
  }
  for (const k of Array.from(cycleTxClosedImmutableCache.keys())) {
    if (k.startsWith(prefix)) cycleTxClosedImmutableCache.delete(k);
  }
}

function isFirestoreIndexPrecondition(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code || '';
  const msg = error instanceof Error ? error.message : String(error || '');
  return code === 'failed-precondition' || /requires an index|failed[-_ ]precondition/i.test(msg);
}

/**
 * Subscribe ONLY to transactions belonging to the active cycle.
 * Keeps Firestore reads O(cycle_size) instead of O(all_history).
 * Includes automatic fallback if a custom Firestore instance requires an index.
 */
export function subscribeCycleTransactions(
  workspaceId: string,
  cycleId: string,
  onUpdate: (transactions: LedgerTransaction[]) => void,
  onError: (err: Error) => void,
  options?: { onPermissionDenied?: () => void },
): () => void {
  let disposed = false;
  let activeUnsub: (() => void) | null = null;
  const cacheKey = `${workspaceId}:${cycleId}`;
  const path = `workspaces/${workspaceId}/transactions`;

  const cached = getCachedCycleTransactions(workspaceId, cycleId);
  if (cached) {
    onUpdate(cached);
  }

  const attach = (useCycleWhere: boolean) => {
    if (disposed) return;
    if (activeUnsub) {
      try {
        activeUnsub();
      } catch {
        // Ignore teardown errors
      }
      activeUnsub = null;
    }

    const q = useCycleWhere
      ? query(
          collection(db, 'workspaces', workspaceId, 'transactions'),
          where('workspace_id', '==', workspaceId),
          where('cycle_id', '==', cycleId),
        )
      : query(
          collection(db, 'workspaces', workspaceId, 'transactions'),
          where('workspace_id', '==', workspaceId),
        );

    const unsub = onSnapshot(
      q,
      (snap) => {
        if (disposed) return;
        const raw = snap.docs.map((d) => d.data() as LedgerTransaction);
        const items = (useCycleWhere ? raw : raw.filter((tx) => tx.cycle_id === cycleId)).sort(
          (a, b) => b.server_seq - a.server_seq,
        );
        cycleTxMemoryCache.set(cacheKey, items);
        onUpdate(items);
      },
      (error) => {
        if (disposed || !auth.currentUser) return;
        if (useCycleWhere && isFirestoreIndexPrecondition(error)) {
          attach(false);
          return;
        }
        if (isFirestorePermissionDenied(error) && options?.onPermissionDenied) {
          disposed = true;
          if (activeUnsub) activeUnsub();
          options.onPermissionDenied();
          return;
        }
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (wrapped) {
          onError(wrapped as Error);
        }
      },
    );

    if (disposed) {
      unsub();
    } else {
      activeUnsub = unsub;
    }
  };

  attach(true);

  return () => {
    disposed = true;
    if (activeUnsub) {
      try {
        activeUnsub();
      } catch {
        // Ignore teardown errors
      }
      activeUnsub = null;
    }
  };
}

/**
 * Lazy-subscribe all workspace transactions ONLY for cumulative views (e.g. Funds & Accounts
 * physical wallet balances across cycles).
 */
export function subscribeAllWorkspaceTransactions(
  workspaceId: string,
  onUpdate: (transactions: LedgerTransaction[]) => void,
  onError: (err: Error) => void,
  onPermissionDenied?: () => void,
): () => void {
  let disposed = false;
  const path = `workspaces/${workspaceId}/transactions`;
  const q = query(
    collection(db, 'workspaces', workspaceId, 'transactions'),
    where('workspace_id', '==', workspaceId),
  );
  const unsub = onSnapshot(
    q,
    (snap) => {
      if (disposed) return;
      const items = snap.docs
        .map((d) => d.data() as LedgerTransaction)
        .sort((a, b) => b.server_seq - a.server_seq);
      onUpdate(items);
    },
    (error) => {
      if (disposed || !auth.currentUser) return;
      if (isFirestorePermissionDenied(error) && onPermissionDenied) {
        disposed = true;
        unsub();
        onPermissionDenied();
        return;
      }
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    },
  );
  return () => {
    disposed = true;
    unsub();
  };
}

/**
 * One-shot cycle-scoped fetch for paginated Cycle History rows that lack a stored closed_summary.
 * Closed cycles are cached permanently for the session since closed cycles are immutable.
 */
export async function fetchCycleTransactionsOnce(
  workspaceId: string,
  cycleId: string,
  isClosed = false,
): Promise<LedgerTransaction[]> {
  const key = `${workspaceId}:${cycleId}`;
  if (isClosed && cycleTxClosedImmutableCache.has(key)) {
    return cycleTxClosedImmutableCache.get(key)!;
  }
  const path = `workspaces/${workspaceId}/transactions`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'workspaces', workspaceId, 'transactions'),
        where('workspace_id', '==', workspaceId),
        where('cycle_id', '==', cycleId),
      ),
    );
    const items = snap.docs
      .map((d) => d.data() as LedgerTransaction)
      .sort((a, b) => b.server_seq - a.server_seq);
    cycleTxMemoryCache.set(key, items);
    if (isClosed) cycleTxClosedImmutableCache.set(key, items);
    return items;
  } catch (err) {
    if (isFirestoreIndexPrecondition(err)) {
      const snap = await getDocs(
        query(
          collection(db, 'workspaces', workspaceId, 'transactions'),
          where('workspace_id', '==', workspaceId),
        ),
      );
      const items = snap.docs
        .map((d) => d.data() as LedgerTransaction)
        .filter((tx) => tx.cycle_id === cycleId)
        .sort((a, b) => b.server_seq - a.server_seq);
      cycleTxMemoryCache.set(key, items);
      if (isClosed) cycleTxClosedImmutableCache.set(key, items);
      return items;
    }
    handleFirestoreError(err, OperationType.LIST, path);
    return [];
  }
}

export function buildCycleSummarySnapshot(
  cycle: Cycle,
  members: WorkspaceMember[],
  transactions: LedgerTransaction[],
): CycleSummarySnapshot {
  const cycleTxs = transactions.filter((tx) => tx.cycle_id === cycle.id);
  const metrics = computeCycleMetrics(cycle, members, cycleTxs);
  const { fundDeltas, accountDeltas } = computeCycleFundAndAccountDeltas(cycleTxs);
  return {
    total_contributions: Math.max(0, Math.round(metrics.total_contributions)),
    total_expenses: Math.max(0, Math.round(metrics.total_expenses)),
    pool_balance: Math.round(metrics.pool_balance),
    approved_tx_count: cycleTxs.filter((tx) => tx.status === 'APPROVED').length,
    pending_tx_count: cycleTxs.filter((tx) => tx.status === 'PENDING').length,
    fund_deltas: fundDeltas,
    account_deltas: accountDeltas,
    computed_at: nowIso(),
  };
}

/**
 * Best-effort one-time immutable backfill of closed_summary on legacy CLOSED cycles.
 * Succeeds silently for OWNER/ADMIN and ignores non-admin or already-populated docs.
 */
export async function backfillCycleClosedSummary(
  workspaceId: string,
  cycleId: string,
  summary: CycleSummarySnapshot,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, 'cycles', cycleId), {
      closed_summary: summary,
    });
  } catch {
    // Best-effort optimization only; ignore permission or already-set conflicts
  }
}

/** Lazy-subscribe recurring rules only when the Recurring tab is active. */
export function subscribeWorkspaceRecurringRules(
  workspaceId: string,
  onUpdate: (partial: Partial<WorkspaceHydratedData>) => void,
  onError: (err: Error) => void,
  onPermissionDenied?: () => void,
): () => void {
  let disposed = false;
  const path = `workspaces/${workspaceId}/recurring_rules`;
  const q = query(collection(db, 'workspaces', workspaceId, 'recurring_rules'), where('workspace_id', '==', workspaceId));
  const unsub = onSnapshot(
    q,
    (snap) => {
      if (disposed) return;
      const items = snap.docs
        .map((d) => d.data() as RecurringRule)
        .sort((a, b) => a.next_run_at.localeCompare(b.next_run_at));
      onUpdate({ recurringRules: items });
    },
    (error) => {
      if (disposed || !auth.currentUser) return;
      if (isFirestorePermissionDenied(error) && onPermissionDenied) {
        disposed = true;
        unsub();
        onPermissionDenied();
        return;
      }
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    },
  );
  return () => {
    disposed = true;
    unsub();
  };
}

/** Lazy-subscribe audit logs (capped to latest 100) & export bundles (latest 50) only when Audit tab is active. */
export function subscribeWorkspaceAuditData(
  workspaceId: string,
  onUpdate: (partial: Partial<WorkspaceHydratedData>) => void,
  onError: (err: Error) => void,
  onPermissionDenied?: () => void,
): () => void {
  const unsubs: Array<() => void> = [];
  let disposed = false;
  let permHandled = false;

  const disposeAll = () => {
    if (disposed) return;
    disposed = true;
    for (const u of unsubs.splice(0, unsubs.length)) {
      try {
        u();
      } catch {
        // Ignore teardown errors
      }
    }
  };

  const subLimited = <T extends { created_at: string }>(
    subName: string,
    key: keyof WorkspaceHydratedData,
    maxDocs: number,
  ) => {
    if (disposed) return;
    const path = `workspaces/${workspaceId}/${subName}`;
    const q = query(
      collection(db, 'workspaces', workspaceId, subName),
      where('workspace_id', '==', workspaceId),
      limit(maxDocs),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        if (disposed) return;
        const items = snap.docs
          .map((d) => d.data() as T)
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        onUpdate({ [key]: items } as Partial<WorkspaceHydratedData>);
      },
      (error) => {
        if (disposed || !auth.currentUser) return;
        if (isFirestorePermissionDenied(error) && onPermissionDenied) {
          disposeAll();
          if (!permHandled) {
            permHandled = true;
            onPermissionDenied();
          }
          return;
        }
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (wrapped) {
          onError(wrapped as Error);
        }
      },
    );
    if (disposed) {
      unsub();
    } else {
      unsubs.push(unsub);
    }
  };

  subLimited<AuditLog>('audit_logs', 'auditLogs', 100);
  subLimited<ExportBundle>('export_bundles', 'exportBundles', 50);

  return disposeAll;
}

export async function appendAuditLog(params: {
  workspaceId: string;
  actorMemberId: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  oldSummary?: string;
  newSummary?: string;
}): Promise<AuditLog> {
  const uid = requireUid();
  const id = generateId('aud');
  const log: AuditLog = {
    id,
    workspace_id: params.workspaceId,
    actor_uid: uid,
    actor_member_id: params.actorMemberId || 'SYSTEM',
    actor_name: params.actorName.slice(0, 120),
    action: params.action.slice(0, 80),
    entity_type: params.entityType.slice(0, 64),
    entity_id: params.entityId.slice(0, 128),
    old_summary: (params.oldSummary ?? '').slice(0, 1000),
    new_summary: (params.newSummary ?? '').slice(0, 1000),
    created_at: nowIso(),
  };
  const path = `workspaces/${params.workspaceId}/audit_logs/${id}`;
  try {
    await setDoc(doc(db, 'workspaces', params.workspaceId, 'audit_logs', id), log);
    return log;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function createWorkspace(params: {
  name: string;
  mode: WorkspaceMode;
  baseCurrency: string;
  ownerDisplayName: string;
  ownerPaymentBankBin?: string;
  ownerPaymentAccountNo?: string;
  ownerPaymentAccountName?: string;
}): Promise<Workspace> {
  const uid = requireUid();
  const wsId = generateId('ws');
  const now = nowIso();
  const ws: Workspace = {
    id: wsId,
    name: params.name.trim().slice(0, 120),
    mode: params.mode,
    base_currency: params.baseCurrency || 'VND',
    approval_required: params.mode === 'ORGANIZATION',
    default_settlement_mode: params.mode === 'GROUP' ? 'HYBRID' : 'POOL_ONLY',
    default_rollover_mode: params.mode === 'GROUP' ? 'FULL_ROLLOVER' : 'POOL_ONLY_ROLLOVER',
    owner_uid: uid,
    member_uids: [uid],
    member_roles: { [uid]: 'OWNER' },
    next_server_seq: 1,
    last_claimed_member_id: '',
    archived: false,
    created_at: now,
    updated_at: now,
  };

  const ownerMemberId = generateId('mem');
  const ownerMember: WorkspaceMember = {
    id: ownerMemberId,
    workspace_id: wsId,
    user_id: uid,
    display_name: params.ownerDisplayName.slice(0, 120),
    member_kind: 'REAL',
    base_role: 'OWNER',
    default_weight: 1,
    sponsored_by_member_id: '',
    sub_group_id: '',
    claim_token: '',
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: (params.ownerPaymentBankBin || '').trim().slice(0, 16),
    payment_account_no: (params.ownerPaymentAccountNo || '').trim().slice(0, 32),
    payment_account_name: (params.ownerPaymentAccountName || params.ownerDisplayName)
      .trim()
      .toUpperCase()
      .slice(0, 120),
    created_at: now,
  };

  const fundId = generateId('fnd');
  const defaultFund: Fund = {
    id: fundId,
    workspace_id: wsId,
    name: params.mode === 'PERSONAL' ? 'Quỹ Sinh Hoạt' : params.mode === 'GROUP' ? 'Quỹ Chung Nhóm' : 'Quỹ Vận Hành',
    code: 'GEN',
    budget_cap: 0,
    sub_group_id: '',
    is_active: true,
    created_at: now,
  };

  const accId = generateId('acc');
  const defaultAcc: PaymentAccount = {
    id: accId,
    workspace_id: wsId,
    name: 'Tài khoản Quỹ chính',
    account_type: 'CASH',
    bank_bin: '',
    bank_name: '',
    account_number: '',
    account_holder: params.ownerDisplayName.toUpperCase().slice(0, 120),
    opening_balance: 0,
    currency: ws.base_currency,
    created_at: now,
  };

  const cycleId = generateId('cyc');
  const cycle: Cycle = {
    id: cycleId,
    workspace_id: wsId,
    name: `Kỳ ${new Date().getMonth() + 1}/${new Date().getFullYear()}`,
    code: `K${new Date().getMonth() + 1}`,
    status: 'OPEN',
    settlement_mode: ws.default_settlement_mode,
    rollover_mode: ws.default_rollover_mode,
    public_token: generateToken(16),
    privacy_masked: false,
    opening_pool_balance: 0,
    source_cycle_id: '',
    start_date: now.slice(0, 10),
    end_date: '',
    closed_at: '',
    created_at: now,
  };

  try {
    await setDoc(doc(db, 'workspaces', wsId), ws);
    const batch = writeBatch(db);
    batch.set(doc(db, 'workspaces', wsId, 'members', ownerMemberId), ownerMember);
    batch.set(doc(db, 'workspaces', wsId, 'funds', fundId), defaultFund);
    batch.set(doc(db, 'workspaces', wsId, 'payment_accounts', accId), defaultAcc);
    batch.set(doc(db, 'workspaces', wsId, 'cycles', cycleId), cycle);
    await batch.commit();

    await appendAuditLog({
      workspaceId: wsId,
      actorMemberId: ownerMemberId,
      actorName: ownerMember.display_name,
      action: 'CREATE_WORKSPACE',
      entityType: 'WORKSPACE',
      entityId: wsId,
      newSummary: `${ws.name} (${ws.mode})`,
    });
    return ws;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `workspaces/${wsId}`);
  }
}

export async function updateWorkspaceSettings(
  workspaceId: string,
  patch: Partial<
    Pick<
      Workspace,
      'name' | 'approval_required' | 'default_settlement_mode' | 'default_rollover_mode' | 'archived'
    >
  >,
  actor: { id: string; name: string },
): Promise<void> {
  const path = `workspaces/${workspaceId}`;
  const sanitized = { ...patch };
  if (typeof sanitized.name === 'string') {
    const trimmed = sanitized.name.trim().slice(0, 120);
    if (!trimmed) throw new Error('Tên không gian quỹ không được để trống.');
    sanitized.name = trimmed;
  }
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId), {
      ...sanitized,
      updated_at: nowIso(),
    });
    await appendAuditLog({
      workspaceId,
      actorMemberId: actor.id,
      actorName: actor.name,
      action: 'UPDATE_WORKSPACE_SETTINGS',
      entityType: 'WORKSPACE',
      entityId: workspaceId,
      newSummary: JSON.stringify(sanitized),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function transferWorkspaceOwnership(params: {
  workspace: Workspace;
  currentOwnerMember: WorkspaceMember;
  targetMember: WorkspaceMember;
}): Promise<void> {
  const uid = requireUid();
  if (params.workspace.owner_uid !== uid) {
    throw new Error('Chỉ Chủ quỹ hiện tại mới có quyền chuyển giao quyền sở hữu.');
  }
  if (params.targetMember.member_kind !== 'REAL' || !params.targetMember.user_id) {
    throw new Error('Người nhận quyền phải là thành viên đã liên kết tài khoản đăng nhập.');
  }
  if (params.targetMember.user_id === uid) {
    throw new Error('Bạn hiện đã là Chủ quỹ của không gian này.');
  }
  const wsPath = `workspaces/${params.workspace.id}`;
  const nextMemberUids = Array.from(
    new Set([...params.workspace.member_uids, params.targetMember.user_id]),
  ).slice(0, 50);

  const nextMemberRoles: Record<string, BaseRole> = {
    ...(params.workspace.member_roles || {}),
    [params.targetMember.user_id]: 'OWNER',
    [uid]: 'ADMIN',
  };

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'workspaces', params.workspace.id), {
      owner_uid: params.targetMember.user_id,
      member_uids: nextMemberUids,
      member_roles: nextMemberRoles,
      updated_at: nowIso(),
    });
    batch.update(
      doc(db, 'workspaces', params.workspace.id, 'members', params.targetMember.id),
      { base_role: 'OWNER' },
    );
    batch.update(
      doc(db, 'workspaces', params.workspace.id, 'members', params.currentOwnerMember.id),
      { base_role: 'ADMIN' },
    );
    await batch.commit();
    await appendAuditLog({
      workspaceId: params.workspace.id,
      actorMemberId: params.currentOwnerMember.id,
      actorName: params.currentOwnerMember.display_name,
      action: 'TRANSFER_OWNERSHIP',
      entityType: 'WORKSPACE',
      entityId: params.workspace.id,
      oldSummary: `${params.currentOwnerMember.display_name} (OWNER)`,
      newSummary: `${params.targetMember.display_name} (OWNER)`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, wsPath);
  }
}

/**
 * Validates integer split allocation: EXACT_AMOUNT must match `baseAmt` to the cent,
 * while equal/weighted/percentage splits may ceil-round up by at most 1 unit per member
 * with the small surplus retained in the shared pool.
 */
function validateTransactionSplitSum(
  baseAmt: number,
  splits: TransactionSplit[],
  splitMode: SplitMode,
  transferTag?: string,
): void {
  if (splits.length === 0 || transferTag === 'CARRY_OVER_IN') return;
  const splitSum = splits.reduce((acc, s) => acc + Math.round(s.amount), 0);
  if (splitMode === 'EXACT_AMOUNT') {
    if (splitSum !== baseAmt) {
      throw new Error(`Tổng phân bổ chia tiền (${splitSum}) phải khớp chính xác số tiền gốc (${baseAmt}).`);
    }
    return;
  }
  if (splitSum < baseAmt || splitSum > baseAmt + splits.length) {
    throw new Error(
      `Tổng phân bổ chia tiền (${splitSum}) không hợp lệ so với số tiền gốc (${baseAmt}).`,
    );
  }
}

export async function postLedgerTransaction(params: {
  workspace: Workspace;
  cycle: Cycle;
  actorMember: WorkspaceMember;
  txType: TxType;
  title: string;
  notes?: string;
  payerMemberId: string;
  fundId: string;
  toFundId?: string;
  paymentAccountId: string;
  toPaymentAccountId?: string;
  originalAmount: number;
  originalCurrency: string;
  exchangeRate: number;
  baseAmount: number;
  splitMode: SplitMode;
  splits: TransactionSplit[];
  parentTransactionId?: string;
  transferTag?: '' | 'INTERNAL' | 'CARRY_OVER_OUT' | 'CARRY_OVER_IN';
  eInvoiceTaxCode?: string;
  eInvoiceNumber?: string;
  receiptFilename?: string;
  occurredAt?: string;
  forceApproved?: boolean;
  allowSettling?: boolean;
}): Promise<LedgerTransaction> {
  const uid = requireUid();
  const blockedByCycleStatus =
    params.cycle.status === 'CLOSED' ||
    (params.cycle.status === 'SETTLING' && !params.allowSettling);
  if (blockedByCycleStatus && !params.transferTag?.startsWith('CARRY_OVER')) {
    throw new Error(
      `Kỳ quỹ "${params.cycle.name}" đã khóa sổ nên không thể thêm giao dịch mới.`,
    );
  }

  const cleanTax = (params.eInvoiceTaxCode ?? '').trim().slice(0, 32);
  const cleanInv = (params.eInvoiceNumber ?? '').trim().slice(0, 64);
  const einvoiceLockKey =
    cleanTax && cleanInv
      ? `${cleanTax.replace(/[^a-zA-Z0-9]/g, '')}_${cleanInv.replace(/[^a-zA-Z0-9]/g, '')}`.slice(0, 120)
      : '';

  // Verify integer split invariant
  const baseAmt = Math.max(0, Math.round(params.baseAmount));
  validateTransactionSplitSum(baseAmt, params.splits, params.splitMode, params.transferTag);

  const needsApproval = doesTransactionRequireApproval({
    workspace: params.workspace,
    actorMember: params.actorMember,
    txType: params.txType,
    parentTransactionId: params.parentTransactionId,
    forceApproved: params.forceApproved,
  });

  const wsRef = doc(db, 'workspaces', params.workspace.id);
  const txId = generateId('tx');
  const txRef = doc(db, 'workspaces', params.workspace.id, 'transactions', txId);
  const einvoiceRef = einvoiceLockKey
    ? doc(db, 'workspaces', params.workspace.id, 'einvoice_index', einvoiceLockKey)
    : null;
  const now = nowIso();
  const path = `workspaces/${params.workspace.id}/transactions/${txId}`;

  try {
    const committedTx = await runTransaction(db, async (transaction) => {
      const wsSnap = await transaction.get(wsRef);
      const currentSeq = wsSnap.exists()
        ? ((wsSnap.data() as Workspace).next_server_seq || 1)
        : params.workspace.next_server_seq;

      if (einvoiceRef) {
        const existingLock = await transaction.get(einvoiceRef);
        if (existingLock.exists()) {
          throw new Error(
            `Hóa đơn điện tử trùng lặp: MST ${cleanTax} · Số HĐ ${cleanInv} đã được thanh toán trước đó!`,
          );
        }
      }

      const tx: LedgerTransaction = {
        id: txId,
        workspace_id: params.workspace.id,
        cycle_id: params.cycle.id,
        server_seq: currentSeq,
        tx_type: params.txType,
        status: needsApproval ? 'PENDING' : 'APPROVED',
        title: params.title.trim().slice(0, 200),
        notes: (params.notes ?? '').trim().slice(0, 500),
        payer_member_id: params.payerMemberId || SYSTEM_POOL_ID,
        fund_id: params.fundId || '',
        to_fund_id: params.toFundId || '',
        payment_account_id: params.paymentAccountId || '',
        to_payment_account_id: params.toPaymentAccountId || '',
        original_amount: Math.max(0, Math.round(params.originalAmount)),
        original_currency: (params.originalCurrency || params.workspace.base_currency).slice(0, 8),
        exchange_rate: Number(params.exchangeRate) > 0 ? Number(params.exchangeRate) : 1,
        base_amount: baseAmt,
        split_mode: params.splitMode,
        splits: params.splits.slice(0, 50).map((s) => ({
          member_id: s.member_id,
          weight: Number.isFinite(Number(s.weight)) ? Math.max(0, Number(s.weight)) : 1,
          amount: Math.round(s.amount),
        })),
        parent_transaction_id: params.parentTransactionId || '',
        transfer_tag: params.transferTag || '',
        e_invoice_tax_code: cleanTax,
        e_invoice_number: cleanInv,
        receipt_filename: (params.receiptFilename ?? '').slice(0, 200),
        created_by_uid: uid,
        created_by_member_id: params.actorMember.id,
        approved_by_member_id: needsApproval ? '' : params.actorMember.id,
        occurred_at: params.occurredAt || now.slice(0, 10),
        created_at: now,
        updated_at: now,
      };

      transaction.set(txRef, tx);
      transaction.update(wsRef, {
        next_server_seq: currentSeq + 1,
        updated_at: now,
      });
      if (einvoiceRef) {
        transaction.set(einvoiceRef, {
          id: einvoiceLockKey,
          workspace_id: params.workspace.id,
          tax_code: cleanTax,
          invoice_number: cleanInv,
          transaction_id: txId,
          created_at: now,
        });
      }
      return tx;
    });

    await appendAuditLog({
      workspaceId: params.workspace.id,
      actorMemberId: params.actorMember.id,
      actorName: params.actorMember.display_name,
      action: `POST_${params.txType}`,
      entityType: 'TRANSACTION',
      entityId: txId,
      newSummary: `#${committedTx.server_seq} ${committedTx.title} · ${committedTx.base_amount} ${params.workspace.base_currency} (${committedTx.status})`,
    });

    return committedTx;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Hóa đơn điện tử trùng lặp:')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export function doesTransactionRequireApproval(params: {
  workspace: Workspace;
  actorMember?: WorkspaceMember;
  txType: TxType;
  parentTransactionId?: string;
  forceApproved?: boolean;
}): boolean {
  if (params.forceApproved) return false;
  if (params.workspace.mode === 'PERSONAL' || !params.workspace.approval_required) return false;

  const isAdminActor =
    params.actorMember?.base_role === 'OWNER' ||
    params.actorMember?.base_role === 'ADMIN';

  const isGovernedType =
    params.txType === 'EXPENSE' ||
    params.txType === 'ADVANCE' ||
    params.txType === 'SETTLE_ADVANCE' ||
    params.txType === 'REFUND' ||
    (params.txType === 'TRANSFER' && Boolean(params.parentTransactionId));

  // When approval_required is active, non-admin writers must go through approval for ALL tx types
  // (including CONTRIBUTION and TRANSFER) to prevent self-approved deposit forgery.
  if (!isAdminActor) return true;

  if (!isGovernedType) return false;

  if (params.workspace.mode === 'ORGANIZATION') {
    return true;
  }

  // GROUP with approval_required enabled: OWNER/ADMIN actions auto-approve for smooth UX.
  return false;
}

export async function reviewPendingTransaction(params: {
  workspaceId: string;
  tx: LedgerTransaction;
  decision: 'APPROVED' | 'REJECTED';
  approver: WorkspaceMember;
}): Promise<void> {
  if (params.tx.status !== 'PENDING') {
    throw new Error('Chỉ có thể duyệt hoặc từ chối giao dịch đang chờ duyệt.');
  }
  const path = `workspaces/${params.workspaceId}/transactions/${params.tx.id}`;
  try {
    await updateDoc(doc(db, 'workspaces', params.workspaceId, 'transactions', params.tx.id), {
      status: params.decision,
      approved_by_member_id: params.approver.id,
      updated_at: nowIso(),
    });
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.approver.id,
      actorName: params.approver.display_name,
      action: params.decision === 'APPROVED' ? 'APPROVE_TRANSACTION' : 'REJECT_TRANSACTION',
      entityType: 'TRANSACTION',
      entityId: params.tx.id,
      oldSummary: `status=PENDING · ${params.tx.base_amount}`,
      newSummary: `status=${params.decision} · ${params.tx.title}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updatePendingTransaction(params: {
  workspace: Workspace;
  tx: LedgerTransaction;
  actorMember: WorkspaceMember;
  title: string;
  notes?: string;
  payerMemberId: string;
  fundId: string;
  toFundId?: string;
  paymentAccountId: string;
  toPaymentAccountId?: string;
  originalAmount: number;
  originalCurrency: string;
  exchangeRate: number;
  baseAmount: number;
  splitMode: SplitMode;
  splits: TransactionSplit[];
  eInvoiceTaxCode?: string;
  eInvoiceNumber?: string;
  receiptFilename?: string;
  occurredAt?: string;
}): Promise<void> {
  if (params.tx.status !== 'PENDING') {
    throw new Error('Chỉ có thể chỉnh sửa giao dịch khi còn ở trạng thái Chờ duyệt.');
  }
  const cleanTitle = params.title.trim().slice(0, 200);
  if (!cleanTitle) {
    throw new Error('Vui lòng nhập diễn giải giao dịch.');
  }
  const baseAmt = Math.max(0, Math.round(params.baseAmount));
  if (baseAmt <= 0) {
    throw new Error('Số tiền phải lớn hơn 0.');
  }
  validateTransactionSplitSum(baseAmt, params.splits, params.splitMode, params.tx.transfer_tag);

  const now = nowIso();
  const path = `workspaces/${params.workspace.id}/transactions/${params.tx.id}`;
  try {
    await updateDoc(doc(db, 'workspaces', params.workspace.id, 'transactions', params.tx.id), {
      title: cleanTitle,
      notes: (params.notes ?? '').trim().slice(0, 500),
      payer_member_id: params.payerMemberId || SYSTEM_POOL_ID,
      fund_id: params.fundId || '',
      to_fund_id: params.toFundId || '',
      payment_account_id: params.paymentAccountId || '',
      to_payment_account_id: params.toPaymentAccountId || '',
      original_amount: Math.max(0, Math.round(params.originalAmount)),
      original_currency: (params.originalCurrency || params.workspace.base_currency).slice(0, 8),
      exchange_rate: Number(params.exchangeRate) > 0 ? Number(params.exchangeRate) : 1,
      base_amount: baseAmt,
      split_mode: params.splitMode,
      splits: params.splits.slice(0, 50).map((s) => ({
        member_id: s.member_id,
        weight: Number.isFinite(Number(s.weight)) ? Math.max(0, Number(s.weight)) : 1,
        amount: Math.round(s.amount),
      })),
      e_invoice_tax_code: (params.eInvoiceTaxCode ?? '').trim().slice(0, 32),
      e_invoice_number: (params.eInvoiceNumber ?? '').trim().slice(0, 64),
      receipt_filename: (params.receiptFilename ?? '').slice(0, 200),
      occurred_at: params.occurredAt || params.tx.occurred_at,
      updated_at: now,
    });

    await appendAuditLog({
      workspaceId: params.workspace.id,
      actorMemberId: params.actorMember.id,
      actorName: params.actorMember.display_name,
      action: 'UPDATE_PENDING_TRANSACTION',
      entityType: 'TRANSACTION',
      entityId: params.tx.id,
      oldSummary: `#${params.tx.server_seq} ${params.tx.title} · ${params.tx.base_amount}`,
      newSummary: `#${params.tx.server_seq} ${cleanTitle} · ${baseAmt} (PENDING)`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function addWorkspaceMember(params: {
  workspaceId: string;
  displayName: string;
  memberKind: MemberKind;
  baseRole: BaseRole;
  defaultWeight: number;
  sponsoredByMemberId: string;
  subGroupId: string;
  paymentBankBin?: string;
  paymentAccountNo?: string;
  actor: WorkspaceMember;
}): Promise<WorkspaceMember> {
  const id = generateId('mem');
  const now = nowIso();
  const secretToken = params.memberKind === 'REAL' ? '' : generateToken(14);
  const memberDocForDb: WorkspaceMember = {
    id,
    workspace_id: params.workspaceId,
    user_id: '',
    display_name: params.displayName.trim().slice(0, 120),
    member_kind: params.memberKind,
    base_role: params.baseRole,
    default_weight: Math.max(0.1, Number(params.defaultWeight) || 1),
    sponsored_by_member_id: params.memberKind === 'REAL' ? '' : params.sponsoredByMemberId,
    sub_group_id: params.subGroupId || '',
    claim_token: '',
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: params.paymentBankBin || '970436',
    payment_account_no: params.paymentAccountNo || '',
    payment_account_name: params.displayName.trim().toUpperCase().slice(0, 120),
    created_at: now,
  };
  const path = `workspaces/${params.workspaceId}/members/${id}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'workspaces', params.workspaceId, 'members', id), memberDocForDb);
    if (secretToken) {
      batch.set(doc(db, 'workspaces', params.workspaceId, 'member_secrets', id), {
        id,
        workspace_id: params.workspaceId,
        claim_token: secretToken,
        created_at: now,
      });
    }
    await batch.commit();
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'ADD_MEMBER',
      entityType: 'MEMBER',
      entityId: id,
      newSummary: `${memberDocForDb.display_name} (${memberDocForDb.member_kind}, w=${memberDocForDb.default_weight})`,
    });
    return { ...memberDocForDb, claim_token: secretToken };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

/**
 * Atomic Deduplication Merge: Reassigns mutable contribution_requests and settlement_items,
 * marks source virtual member status='MERGED' pointing to target REAL member so immutable
 * historical ledger entries resolve cleanly to target via resolveMemberId().
 */
export async function mergeVirtualMemberIntoReal(params: {
  workspaceId: string;
  sourceMember: WorkspaceMember;
  targetMember: WorkspaceMember;
  contributionRequests: ContributionRequest[];
  settlementItems: SettlementItem[];
  actor: WorkspaceMember;
}): Promise<void> {
  if (params.sourceMember.id === params.targetMember.id) {
    throw new Error('Không thể gộp cùng một thành viên.');
  }
  const path = `workspaces/${params.workspaceId}/members/${params.sourceMember.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'workspaces', params.workspaceId, 'members', params.sourceMember.id), {
      status: 'MERGED',
      merged_into_member_id: params.targetMember.id,
      claim_token: '',
    });
    batch.delete(doc(db, 'workspaces', params.workspaceId, 'member_secrets', params.sourceMember.id));
    for (const req of params.contributionRequests) {
      if (req.member_id === params.sourceMember.id) {
        batch.update(doc(db, 'workspaces', params.workspaceId, 'contribution_requests', req.id), {
          member_id: params.targetMember.id,
        });
      }
    }
    for (const st of params.settlementItems) {
      if (st.from_member_id === params.sourceMember.id || st.to_member_id === params.sourceMember.id) {
        batch.update(doc(db, 'workspaces', params.workspaceId, 'settlement_items', st.id), {
          from_member_id: st.from_member_id === params.sourceMember.id ? params.targetMember.id : st.from_member_id,
          to_member_id: st.to_member_id === params.sourceMember.id ? params.targetMember.id : st.to_member_id,
        });
      }
    }
    await batch.commit();

    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'MERGE_MEMBER',
      entityType: 'MEMBER',
      entityId: params.sourceMember.id,
      oldSummary: `${params.sourceMember.display_name} (${params.sourceMember.member_kind})`,
      newSummary: `MERGED -> ${params.targetMember.display_name} (${params.targetMember.id})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function setMemberLifecycleStatus(params: {
  workspaceId: string;
  member: WorkspaceMember;
  status: 'ACTIVE' | 'EXITED';
  actor: WorkspaceMember;
}): Promise<void> {
  if (params.status === 'EXITED' && params.member.base_role === 'OWNER') {
    throw new Error('Không thể đánh dấu Chủ quỹ rời nhóm. Hãy chuyển quyền Chủ quỹ trước.');
  }
  if (params.member.status === 'ANONYMIZED' || params.member.status === 'MERGED') {
    throw new Error('Không thể thay đổi trạng thái của thành viên đã ẩn danh hoặc đã gộp.');
  }
  const path = `workspaces/${params.workspaceId}/members/${params.member.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'workspaces', params.workspaceId, 'members', params.member.id), {
      status: params.status,
    });
    const cleanUid = (params.member.user_id || '').trim();
    const cleanEmail = (params.member.email || '').trim().toLowerCase();
    if (cleanUid || cleanEmail) {
      const wsPatch: Record<string, unknown> = { updated_at: nowIso() };
      if (params.status === 'EXITED') {
        if (cleanUid) {
          wsPatch.member_uids = arrayRemove(cleanUid);
          wsPatch[`member_roles.${cleanUid}`] = deleteField();
        }
        if (cleanEmail) {
          wsPatch.member_emails = arrayRemove(cleanEmail);
        }
      } else {
        if (cleanUid) {
          wsPatch.member_uids = arrayUnion(cleanUid);
          wsPatch[`member_roles.${cleanUid}`] = params.member.base_role;
        }
        if (cleanEmail) {
          wsPatch.member_emails = arrayUnion(cleanEmail);
        }
      }
      batch.update(doc(db, 'workspaces', params.workspaceId), wsPatch);
    }
    await batch.commit();
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: params.status === 'EXITED' ? 'MARK_MEMBER_EXITED' : 'REACTIVATE_MEMBER',
      entityType: 'MEMBER',
      entityId: params.member.id,
      oldSummary: `${params.member.display_name} (${params.member.status})`,
      newSummary: `${params.member.display_name} (${params.status})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function buildAnonymizedMemberLabel(memberId: string): string {
  const clean = memberId.replace(/^mem_/i, '').replace(/[^A-Za-z0-9]/g, '');
  const suffix = (clean.slice(-4) || '0000').toUpperCase();
  return `Cựu thành viên #${suffix}`;
}

export async function anonymizeMemberAccount(params: {
  workspaceId: string;
  member: WorkspaceMember;
  actor: WorkspaceMember;
}): Promise<string> {
  if (params.member.base_role === 'OWNER') {
    throw new Error('Không thể ẩn danh Chủ quỹ hiện tại. Hãy chuyển quyền Chủ quỹ trước.');
  }
  const anonymizedName = buildAnonymizedMemberLabel(params.member.id);
  const path = `workspaces/${params.workspaceId}/members/${params.member.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'workspaces', params.workspaceId, 'members', params.member.id), {
      user_id: '',
      display_name: anonymizedName,
      claim_token: '',
      email: '',
      avatar_url: '',
      payment_bank_bin: '',
      payment_account_no: '',
      payment_account_name: '',
      status: 'ANONYMIZED',
    });
    batch.delete(doc(db, 'workspaces', params.workspaceId, 'member_secrets', params.member.id));
    const cleanUid = (params.member.user_id || '').trim();
    const cleanEmail = (params.member.email || '').trim().toLowerCase();
    if (cleanUid || cleanEmail) {
      const wsPatch: Record<string, unknown> = { updated_at: nowIso() };
      if (cleanUid) {
        wsPatch.member_uids = arrayRemove(cleanUid);
        wsPatch[`member_roles.${cleanUid}`] = deleteField();
      }
      if (cleanEmail) {
        wsPatch.member_emails = arrayRemove(cleanEmail);
      }
      batch.update(doc(db, 'workspaces', params.workspaceId), wsPatch);
    }
    await batch.commit();
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'ANONYMIZE_MEMBER',
      entityType: 'MEMBER',
      entityId: params.member.id,
      oldSummary: `member_id=${params.member.id} (PII scrubbed)`,
      newSummary: `${anonymizedName} (lịch sử sổ cái được giữ nguyên)`,
    });
    return anonymizedName;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateMemberProfile(params: {
  workspaceId: string;
  member: WorkspaceMember;
  displayName: string;
  defaultWeight: number;
  paymentBankBin: string;
  paymentAccountNo: string;
  paymentAccountName: string;
  actor: WorkspaceMember;
}): Promise<void> {
  const cleanName = params.displayName.trim().slice(0, 120);
  if (!cleanName) throw new Error('Tên hiển thị không được để trống.');
  const cleanWeight = Math.min(100, Math.max(0.1, Number(params.defaultWeight) || 1));
  const path = `workspaces/${params.workspaceId}/members/${params.member.id}`;
  const isAdminActor = params.actor.base_role === 'OWNER' || params.actor.base_role === 'ADMIN';
  try {
    await updateDoc(doc(db, 'workspaces', params.workspaceId, 'members', params.member.id), {
      display_name: cleanName,
      ...(isAdminActor ? { default_weight: cleanWeight } : {}),
      payment_bank_bin: params.paymentBankBin.trim().slice(0, 16),
      payment_account_no: params.paymentAccountNo.trim().slice(0, 32),
      payment_account_name: params.paymentAccountName.trim().toUpperCase().slice(0, 120),
    });
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'UPDATE_MEMBER_PROFILE',
      entityType: 'MEMBER',
      entityId: params.member.id,
      oldSummary: `${params.member.display_name} (w=${params.member.default_weight})`,
      newSummary: `${cleanName}${isAdminActor ? ` (w=${cleanWeight})` : ''}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateWorkspaceMember(params: {
  workspaceId: string;
  member: WorkspaceMember;
  displayName: string;
  baseRole: BaseRole;
  defaultWeight: number;
  sponsoredByMemberId: string;
  subGroupId: string;
  paymentBankBin?: string;
  paymentAccountNo?: string;
  paymentAccountName?: string;
  actor: WorkspaceMember;
}): Promise<void> {
  const cleanName = params.displayName.trim().slice(0, 120);
  if (!cleanName) throw new Error('Tên thành viên không được để trống.');
  const cleanWeight = Math.min(100, Math.max(0.1, Number(params.defaultWeight) || 1));
  const nextRole: BaseRole = params.member.base_role === 'OWNER' ? 'OWNER' : params.baseRole;
  const path = `workspaces/${params.workspaceId}/members/${params.member.id}`;
  try {
    await updateDoc(doc(db, 'workspaces', params.workspaceId, 'members', params.member.id), {
      display_name: cleanName,
      base_role: nextRole,
      default_weight: cleanWeight,
      sponsored_by_member_id: params.sponsoredByMemberId || '',
      sub_group_id: params.subGroupId || '',
      payment_bank_bin: (params.paymentBankBin ?? params.member.payment_bank_bin).trim().slice(0, 16),
      payment_account_no: (params.paymentAccountNo ?? params.member.payment_account_no).trim().slice(0, 32),
      payment_account_name: (params.paymentAccountName ?? params.member.payment_account_name)
        .trim()
        .toUpperCase()
        .slice(0, 120),
    });
    // Sync DB-layer RBAC role map on workspace document when linked to a Firebase UID
    if (params.member.user_id && nextRole !== params.member.base_role) {
      const wsRef = doc(db, 'workspaces', params.workspaceId);
      const wsSnap = await getDoc(wsRef);
      if (wsSnap.exists()) {
        const wsData = wsSnap.data() as Workspace;
        const nextRoles: Record<string, BaseRole> = {
          ...(wsData.member_roles || {}),
          [params.member.user_id]: nextRole,
        };
        await updateDoc(wsRef, {
          member_roles: nextRoles,
          updated_at: nowIso(),
        });
      }
    }
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'UPDATE_MEMBER',
      entityType: 'MEMBER',
      entityId: params.member.id,
      oldSummary: `${params.member.display_name} (${params.member.base_role}, w=${params.member.default_weight})`,
      newSummary: `${cleanName} (${nextRole}, w=${cleanWeight})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteWorkspaceMember(params: {
  workspaceId: string;
  member: WorkspaceMember;
  actor: WorkspaceMember;
}): Promise<void> {
  if (params.member.base_role === 'OWNER') {
    throw new Error('Không thể xóa Chủ quỹ. Hãy chuyển quyền Chủ quỹ trước.');
  }
  const path = `workspaces/${params.workspaceId}/members/${params.member.id}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'workspaces', params.workspaceId, 'members', params.member.id));
    batch.delete(doc(db, 'workspaces', params.workspaceId, 'member_secrets', params.member.id));
    const cleanUid = (params.member.user_id || '').trim();
    const cleanEmail = (params.member.email || '').trim().toLowerCase();
    if (cleanUid || cleanEmail) {
      const wsPatch: Record<string, unknown> = { updated_at: nowIso() };
      if (cleanUid) {
        wsPatch.member_uids = arrayRemove(cleanUid);
        wsPatch[`member_roles.${cleanUid}`] = deleteField();
      }
      if (cleanEmail) {
        wsPatch.member_emails = arrayRemove(cleanEmail);
      }
      batch.update(doc(db, 'workspaces', params.workspaceId), wsPatch);
    }
    await batch.commit();
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'DELETE_MEMBER',
      entityType: 'MEMBER',
      entityId: params.member.id,
      oldSummary: `${params.member.display_name} (${params.member.member_kind})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function addSubGroup(params: {
  workspaceId: string;
  name: string;
  kind: SubGroupKind;
  leaderMemberId: string;
  budgetCap: number;
  memberIds?: string[];
  actor: WorkspaceMember;
}): Promise<SubGroup> {
  const id = generateId('sg');
  const sg: SubGroup = {
    id,
    workspace_id: params.workspaceId,
    name: params.name.trim().slice(0, 120),
    kind: params.kind,
    leader_member_id: params.leaderMemberId,
    budget_cap: Math.max(0, Math.round(params.budgetCap)),
    created_at: nowIso(),
  };
  const uniqueMemberIds = Array.from(new Set((params.memberIds || []).filter(Boolean)));
  try {
    if (uniqueMemberIds.length === 0) {
      await setDoc(doc(db, 'workspaces', params.workspaceId, 'sub_groups', id), sg);
    } else {
      const firstChunk = uniqueMemberIds.slice(0, 400);
      const batch = writeBatch(db);
      batch.set(doc(db, 'workspaces', params.workspaceId, 'sub_groups', id), sg);
      for (const memberId of firstChunk) {
        batch.update(doc(db, 'workspaces', params.workspaceId, 'members', memberId), {
          sub_group_id: id,
        });
      }
      await batch.commit();
      for (let i = 400; i < uniqueMemberIds.length; i += 400) {
        const extraBatch = writeBatch(db);
        for (const memberId of uniqueMemberIds.slice(i, i + 400)) {
          extraBatch.update(doc(db, 'workspaces', params.workspaceId, 'members', memberId), {
            sub_group_id: id,
          });
        }
        await extraBatch.commit();
      }
    }
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'CREATE_SUB_GROUP',
      entityType: 'SUB_GROUP',
      entityId: id,
      newSummary:
        uniqueMemberIds.length > 0
          ? `${sg.name} (${sg.kind}, +${uniqueMemberIds.length} thành viên)`
          : `${sg.name} (${sg.kind})`,
    });
    return sg;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `workspaces/${params.workspaceId}/sub_groups/${id}`);
  }
}

export async function assignSubGroupMembers(params: {
  workspaceId: string;
  subGroup: SubGroup;
  memberIds: string[];
  allMembers: WorkspaceMember[];
  actor: WorkspaceMember;
}): Promise<{ addedCount: number; removedCount: number }> {
  const nextSet = new Set(params.memberIds.filter(Boolean));
  const toAssign: string[] = [];
  const toUnassign: string[] = [];

  for (const m of params.allMembers) {
    if (m.status !== 'ACTIVE') continue;
    const isSelected = nextSet.has(m.id);
    if (isSelected && m.sub_group_id !== params.subGroup.id) {
      toAssign.push(m.id);
    } else if (!isSelected && m.sub_group_id === params.subGroup.id) {
      toUnassign.push(m.id);
    }
  }

  const updates: Array<{ memberId: string; subGroupId: string }> = [
    ...toAssign.map((memberId) => ({ memberId, subGroupId: params.subGroup.id })),
    ...toUnassign.map((memberId) => ({ memberId, subGroupId: '' })),
  ];

  if (updates.length === 0) {
    return { addedCount: 0, removedCount: 0 };
  }

  const path = `workspaces/${params.workspaceId}/sub_groups/${params.subGroup.id}`;
  try {
    for (let i = 0; i < updates.length; i += 400) {
      const batch = writeBatch(db);
      for (const u of updates.slice(i, i + 400)) {
        batch.update(doc(db, 'workspaces', params.workspaceId, 'members', u.memberId), {
          sub_group_id: u.subGroupId,
        });
      }
      await batch.commit();
    }
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'ASSIGN_SUB_GROUP_MEMBERS',
      entityType: 'SUB_GROUP',
      entityId: params.subGroup.id,
      newSummary: `${params.subGroup.name}: +${toAssign.length} / -${toUnassign.length} thành viên`,
    });
    return { addedCount: toAssign.length, removedCount: toUnassign.length };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateSubGroup(params: {
  workspaceId: string;
  subGroup: SubGroup;
  name: string;
  leaderMemberId: string;
  budgetCap: number;
  actor: WorkspaceMember;
}): Promise<void> {
  const cleanName = params.name.trim().slice(0, 120);
  if (!cleanName) throw new Error('Tên nhóm con không được để trống.');
  const cleanCap = Math.max(0, Math.round(Number(params.budgetCap) || 0));
  const path = `workspaces/${params.workspaceId}/sub_groups/${params.subGroup.id}`;
  try {
    await updateDoc(doc(db, 'workspaces', params.workspaceId, 'sub_groups', params.subGroup.id), {
      name: cleanName,
      leader_member_id: params.leaderMemberId || '',
      budget_cap: cleanCap,
    });
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'UPDATE_SUB_GROUP',
      entityType: 'SUB_GROUP',
      entityId: params.subGroup.id,
      oldSummary: `${params.subGroup.name} (cap=${params.subGroup.budget_cap})`,
      newSummary: `${cleanName} (cap=${cleanCap})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteSubGroup(params: {
  workspaceId: string;
  subGroup: SubGroup;
  actor: WorkspaceMember;
}): Promise<void> {
  const path = `workspaces/${params.workspaceId}/sub_groups/${params.subGroup.id}`;
  try {
    await deleteDoc(doc(db, 'workspaces', params.workspaceId, 'sub_groups', params.subGroup.id));
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'DELETE_SUB_GROUP',
      entityType: 'SUB_GROUP',
      entityId: params.subGroup.id,
      oldSummary: params.subGroup.name,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function addFund(params: {
  workspaceId: string;
  name: string;
  code: string;
  budgetCap: number;
  subGroupId: string;
  actor: WorkspaceMember;
}): Promise<Fund> {
  const id = generateId('fnd');
  const fund: Fund = {
    id,
    workspace_id: params.workspaceId,
    name: params.name.trim().slice(0, 120),
    code: params.code.trim().toUpperCase().slice(0, 24) || 'FUND',
    budget_cap: Math.max(0, Math.round(params.budgetCap)),
    sub_group_id: params.subGroupId || '',
    is_active: true,
    created_at: nowIso(),
  };
  try {
    await setDoc(doc(db, 'workspaces', params.workspaceId, 'funds', id), fund);
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'CREATE_FUND',
      entityType: 'FUND',
      entityId: id,
      newSummary: `${fund.name} [${fund.code}]`,
    });
    return fund;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `workspaces/${params.workspaceId}/funds/${id}`);
  }
}

export async function updateFundProfile(params: {
  workspaceId: string;
  fund: Fund;
  name: string;
  code: string;
  budgetCap: number;
  subGroupId?: string;
  isActive: boolean;
  actor: WorkspaceMember;
}): Promise<void> {
  const cleanName = params.name.trim().slice(0, 120);
  const cleanCode = params.code.trim().toUpperCase().slice(0, 24) || params.fund.code;
  const cleanCap = Math.max(0, Math.round(Number(params.budgetCap) || 0));
  if (!cleanName) throw new Error('Tên quỹ mục đích không được để trống.');
  const path = `workspaces/${params.workspaceId}/funds/${params.fund.id}`;
  try {
    await updateDoc(doc(db, 'workspaces', params.workspaceId, 'funds', params.fund.id), {
      name: cleanName,
      code: cleanCode,
      budget_cap: cleanCap,
      sub_group_id: params.subGroupId !== undefined ? params.subGroupId : params.fund.sub_group_id,
      is_active: params.isActive,
    });
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'UPDATE_FUND_PROFILE',
      entityType: 'FUND',
      entityId: params.fund.id,
      oldSummary: `${params.fund.name} [${params.fund.code}] cap=${params.fund.budget_cap}`,
      newSummary: `${cleanName} [${cleanCode}] cap=${cleanCap} active=${params.isActive}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteFund(params: {
  workspaceId: string;
  fund: Fund;
  actor: WorkspaceMember;
}): Promise<void> {
  const path = `workspaces/${params.workspaceId}/funds/${params.fund.id}`;
  try {
    await deleteDoc(doc(db, 'workspaces', params.workspaceId, 'funds', params.fund.id));
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'DELETE_FUND',
      entityType: 'FUND',
      entityId: params.fund.id,
      oldSummary: `${params.fund.name} [${params.fund.code}]`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function addPaymentAccount(params: {
  workspaceId: string;
  name: string;
  accountType: 'CASH' | 'BANK' | 'EWALLET';
  bankBin: string;
  bankName: string;
  accountNumber: string;
  accountHolder: string;
  openingBalance: number;
  currency: string;
  actor: WorkspaceMember;
}): Promise<PaymentAccount> {
  const id = generateId('acc');
  const acc: PaymentAccount = {
    id,
    workspace_id: params.workspaceId,
    name: params.name.trim().slice(0, 120),
    account_type: params.accountType,
    bank_bin: params.bankBin.slice(0, 16),
    bank_name: params.bankName.slice(0, 80),
    account_number: params.accountNumber.trim().slice(0, 32),
    account_holder: params.accountHolder.trim().slice(0, 120),
    opening_balance: Math.round(params.openingBalance),
    currency: params.currency || 'VND',
    created_at: nowIso(),
  };
  try {
    await setDoc(doc(db, 'workspaces', params.workspaceId, 'payment_accounts', id), acc);
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'CREATE_PAYMENT_ACCOUNT',
      entityType: 'PAYMENT_ACCOUNT',
      entityId: id,
      newSummary: `${acc.name} (${acc.account_type})`,
    });
    return acc;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `workspaces/${params.workspaceId}/payment_accounts/${id}`);
  }
}

export async function updatePaymentAccount(params: {
  workspaceId: string;
  account: PaymentAccount;
  name: string;
  bankBin: string;
  bankName: string;
  accountNumber: string;
  accountHolder: string;
  openingBalance: number;
  actor: WorkspaceMember;
}): Promise<void> {
  const cleanName = params.name.trim().slice(0, 120);
  if (!cleanName) throw new Error('Tên tài khoản không được để trống.');
  const path = `workspaces/${params.workspaceId}/payment_accounts/${params.account.id}`;
  try {
    await updateDoc(doc(db, 'workspaces', params.workspaceId, 'payment_accounts', params.account.id), {
      name: cleanName,
      bank_bin: params.bankBin.trim().slice(0, 16),
      bank_name: params.bankName.trim().slice(0, 80),
      account_number: params.accountNumber.trim().slice(0, 32),
      account_holder: params.accountHolder.trim().toUpperCase().slice(0, 120),
      opening_balance: Math.round(Number(params.openingBalance) || 0),
    });
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'UPDATE_PAYMENT_ACCOUNT',
      entityType: 'PAYMENT_ACCOUNT',
      entityId: params.account.id,
      oldSummary: `${params.account.name} (${params.account.account_number})`,
      newSummary: `${cleanName} (${params.accountNumber.trim()})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deletePaymentAccount(params: {
  workspaceId: string;
  account: PaymentAccount;
  actor: WorkspaceMember;
}): Promise<void> {
  const path = `workspaces/${params.workspaceId}/payment_accounts/${params.account.id}`;
  try {
    await deleteDoc(doc(db, 'workspaces', params.workspaceId, 'payment_accounts', params.account.id));
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'DELETE_PAYMENT_ACCOUNT',
      entityType: 'PAYMENT_ACCOUNT',
      entityId: params.account.id,
      oldSummary: `${params.account.name} (${params.account.account_type})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertFundPermission(params: {
  workspaceId: string;
  fundId: string;
  memberId: string;
  role: FundRole;
  actor: WorkspaceMember;
}): Promise<void> {
  const id = `${params.fundId}_${params.memberId}`.slice(0, 120);
  const perm: FundPermission = {
    id,
    workspace_id: params.workspaceId,
    fund_id: params.fundId,
    member_id: params.memberId,
    role: params.role,
    created_at: nowIso(),
  };
  try {
    await setDoc(doc(db, 'workspaces', params.workspaceId, 'fund_permissions', id), perm);
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'SET_FUND_PERMISSION',
      entityType: 'FUND_PERMISSION',
      entityId: id,
      newSummary: `fund=${params.fundId}, member=${params.memberId}, role=${params.role}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `workspaces/${params.workspaceId}/fund_permissions/${id}`);
  }
}

export async function deleteFundPermission(params: {
  workspaceId: string;
  permission: FundPermission;
  actor: WorkspaceMember;
}): Promise<void> {
  const path = `workspaces/${params.workspaceId}/fund_permissions/${params.permission.id}`;
  try {
    await deleteDoc(doc(db, 'workspaces', params.workspaceId, 'fund_permissions', params.permission.id));
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'DELETE_FUND_PERMISSION',
      entityType: 'FUND_PERMISSION',
      entityId: params.permission.id,
      oldSummary: `fund=${params.permission.fund_id}, member=${params.permission.member_id}, role=${params.permission.role}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ==========================================
// RECURRING RULES (THU / CHI ĐỊNH KỲ)
// ==========================================

export async function createRecurringRule(params: {
  workspaceId: string;
  ruleKind: RecurringRuleKind;
  title: string;
  amount: number;
  currency: string;
  fundId: string;
  paymentAccountId: string;
  payerMemberId: string;
  splitMode: 'EQUAL' | 'WEIGHTED' | 'NONE';
  cadence: RecurringCadence;
  dayOfPeriod: number;
  nextRunAt: string;
  actor: WorkspaceMember;
}): Promise<RecurringRule> {
  const id = generateId('rec');
  const rule: RecurringRule = {
    id,
    workspace_id: params.workspaceId,
    rule_kind: params.ruleKind,
    title: params.title.trim().slice(0, 160),
    tx_type: params.ruleKind === 'CONTRIBUTION_CALL' ? 'CONTRIBUTION' : 'EXPENSE',
    amount: Math.max(1, Math.round(params.amount)),
    currency: params.currency || 'VND',
    fund_id: params.fundId,
    payment_account_id: params.paymentAccountId,
    payer_member_id: params.payerMemberId || SYSTEM_POOL_ID,
    split_mode: params.splitMode,
    cadence: params.cadence,
    day_of_period: Math.min(31, Math.max(1, Math.round(params.dayOfPeriod))),
    next_run_at: params.nextRunAt || nowIso().slice(0, 10),
    last_run_at: '',
    is_active: true,
    created_by_member_id: params.actor.id,
    created_at: nowIso(),
  };
  try {
    await setDoc(doc(db, 'workspaces', params.workspaceId, 'recurring_rules', id), rule);
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'CREATE_RECURRING_RULE',
      entityType: 'RECURRING_RULE',
      entityId: id,
      newSummary: `${rule.title} (${rule.rule_kind} · ${rule.cadence} · ${rule.amount})`,
    });
    return rule;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `workspaces/${params.workspaceId}/recurring_rules/${id}`);
  }
}

export async function updateRecurringRule(params: {
  workspaceId: string;
  rule: RecurringRule;
  title: string;
  amount: number;
  cadence: RecurringCadence;
  dayOfPeriod: number;
  nextRunAt: string;
  actor: WorkspaceMember;
}): Promise<void> {
  const cleanTitle = params.title.trim().slice(0, 160);
  const cleanAmount = Math.max(1, Math.round(Number(params.amount) || 0));
  const cleanDay = Math.min(31, Math.max(1, Math.round(Number(params.dayOfPeriod) || 1)));
  if (!cleanTitle) throw new Error('Tiêu đề lịch định kỳ không được để trống.');
  const path = `workspaces/${params.workspaceId}/recurring_rules/${params.rule.id}`;
  try {
    await updateDoc(doc(db, 'workspaces', params.workspaceId, 'recurring_rules', params.rule.id), {
      title: cleanTitle,
      amount: cleanAmount,
      cadence: params.cadence,
      day_of_period: cleanDay,
      next_run_at: params.nextRunAt.slice(0, 32),
    });
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'UPDATE_RECURRING_RULE',
      entityType: 'RECURRING_RULE',
      entityId: params.rule.id,
      oldSummary: `${params.rule.title} (${params.rule.amount})`,
      newSummary: `${cleanTitle} (${cleanAmount}, ${params.cadence})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function toggleRecurringRule(workspaceId: string, rule: RecurringRule, actor: WorkspaceMember): Promise<void> {
  const nextActive = !rule.is_active;
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, 'recurring_rules', rule.id), {
      is_active: nextActive,
    });
    await appendAuditLog({
      workspaceId,
      actorMemberId: actor.id,
      actorName: actor.display_name,
      action: nextActive ? 'ENABLE_RECURRING_RULE' : 'PAUSE_RECURRING_RULE',
      entityType: 'RECURRING_RULE',
      entityId: rule.id,
      newSummary: `${rule.title} -> active=${nextActive}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workspaces/${workspaceId}/recurring_rules/${rule.id}`);
  }
}

export async function deleteRecurringRule(workspaceId: string, rule: RecurringRule, actor: WorkspaceMember): Promise<void> {
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'recurring_rules', rule.id));
    await appendAuditLog({
      workspaceId,
      actorMemberId: actor.id,
      actorName: actor.display_name,
      action: 'DELETE_RECURRING_RULE',
      entityType: 'RECURRING_RULE',
      entityId: rule.id,
      oldSummary: rule.title,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `workspaces/${workspaceId}/recurring_rules/${rule.id}`);
  }
}

/**
 * Execute a recurring rule against an OPEN cycle:
 * - CONTRIBUTION_CALL: generates ContributionRequests for every active member (multiplied by default_weight if WEIGHTED)
 * - FIXED_EXPENSE: posts an EXPENSE transaction (respecting workspace approval_required workflow)
 */
export async function executeRecurringRule(params: {
  workspace: Workspace;
  cycle: Cycle;
  rule: RecurringRule;
  members: WorkspaceMember[];
  actor: WorkspaceMember;
}): Promise<{ createdCount: number; summary: string }> {
  if (params.cycle.status !== 'OPEN') {
    throw new Error('Chỉ có thể kích hoạt lịch định kỳ vào kỳ quỹ đang mở.');
  }
  const activeMembers = params.members.filter((m) => m.status === 'ACTIVE');
  const today = nowIso().slice(0, 10);
  const nextRun = computeNextRunDate(today, params.rule.cadence, params.rule.day_of_period);

  if (params.rule.rule_kind === 'CONTRIBUTION_CALL') {
    // PERSONAL recurring income or ORGANIZATION direct budget inflow -> post CONTRIBUTION directly
    if (
      params.workspace.mode === 'PERSONAL' ||
      (params.workspace.mode === 'ORGANIZATION' && params.rule.split_mode === 'NONE')
    ) {
      const inflowPayerId =
        params.workspace.mode === 'ORGANIZATION'
          ? SYSTEM_POOL_ID
          : params.actor.id || activeMembers[0]?.id || SYSTEM_POOL_ID;

      await postLedgerTransaction({
        workspace: params.workspace,
        cycle: params.cycle,
        actorMember: params.actor,
        txType: 'CONTRIBUTION',
        title: `${params.rule.title} (Định kỳ ${today})`,
        notes: `Tự động ghi từ lịch định kỳ "${params.rule.title}"`,
        payerMemberId: inflowPayerId,
        fundId: params.rule.fund_id,
        paymentAccountId: params.rule.payment_account_id,
        originalAmount: params.rule.amount,
        originalCurrency: params.rule.currency || params.workspace.base_currency,
        exchangeRate: 1,
        baseAmount: params.rule.amount,
        splitMode: 'NONE',
        splits: [],
        occurredAt: today,
      });

      await updateDoc(doc(db, 'workspaces', params.workspace.id, 'recurring_rules', params.rule.id), {
        last_run_at: today,
        next_run_at: nextRun,
      });

      return {
        createdCount: 1,
        summary:
          params.workspace.mode === 'PERSONAL'
            ? `Đã ghi nhận khoản thu nhập định kỳ "${params.rule.title}".`
            : `Đã ghi nhận khoản nạp ngân sách định kỳ "${params.rule.title}".`,
      };
    }

    const batch = writeBatch(db);
    let idx = 1;
    for (const m of activeMembers) {
      const reqId = generateId('creq');
      const mult = params.rule.split_mode === 'WEIGHTED' ? m.default_weight : 1;
      const expected = Math.round(params.rule.amount * mult);
      const refCode = `${params.cycle.code} M${String(idx).padStart(2, '0')}`;
      idx++;
      const req: ContributionRequest = {
        id: reqId,
        workspace_id: params.workspace.id,
        cycle_id: params.cycle.id,
        member_id: m.id,
        fund_id: params.rule.fund_id,
        kind: 'FIXED_QUOTA',
        title: `${params.rule.title} (${today})`,
        reference_code: refCode,
        expected_amount: expected,
        paid_amount: 0,
        prepaid_credit_applied: 0,
        opening_debt_added: 0,
        status: 'UNPAID',
        due_date: nextRun,
        created_at: nowIso(),
      };
      batch.set(doc(db, 'workspaces', params.workspace.id, 'contribution_requests', reqId), req);
    }
    batch.update(doc(db, 'workspaces', params.workspace.id, 'recurring_rules', params.rule.id), {
      last_run_at: today,
      next_run_at: nextRun,
    });
    await batch.commit();

    await appendAuditLog({
      workspaceId: params.workspace.id,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'RUN_RECURRING_CONTRIBUTION',
      entityType: 'RECURRING_RULE',
      entityId: params.rule.id,
      newSummary: `Sinh ${activeMembers.length} yêu cầu thu quỹ cho "${params.rule.title}"`,
    });
    return {
      createdCount: activeMembers.length,
      summary: `Đã tạo ${activeMembers.length} yêu cầu đóng quỹ cho kỳ ${params.cycle.name}.`,
    };
  }

  // FIXED_EXPENSE
  let effectiveSplitMode: SplitMode = 'NONE';
  let effectiveSplits: TransactionSplit[] = [];

  if (params.workspace.mode === 'ORGANIZATION') {
    // Organization fixed expenses are paid from shared pool without member splitting
    effectiveSplitMode = 'NONE';
    effectiveSplits = [];
  } else if (params.workspace.mode === 'PERSONAL') {
    // Personal fixed expenses assign silently to owner to keep pool/net invariant at 0
    const ownerId = params.actor.id || activeMembers[0]?.id;
    effectiveSplitMode = ownerId ? 'EQUAL' : 'NONE';
    effectiveSplits = ownerId ? [{ member_id: ownerId, weight: 1, amount: params.rule.amount }] : [];
  } else {
    const beneficiaries = activeMembers.map((m) => ({
      member_id: m.id,
      weight: params.rule.split_mode === 'WEIGHTED' ? m.default_weight : 1,
    }));
    effectiveSplitMode = params.rule.split_mode === 'NONE' ? 'EQUAL' : params.rule.split_mode;
    const splitRes = calculateSplits({
      baseAmount: params.rule.amount,
      mode: effectiveSplitMode,
      payerMemberId: params.rule.payer_member_id,
      beneficiaries,
    });
    effectiveSplits = splitRes.splits;
  }

  await postLedgerTransaction({
    workspace: params.workspace,
    cycle: params.cycle,
    actorMember: params.actor,
    txType: 'EXPENSE',
    title: `${params.rule.title} (Định kỳ ${today})`,
    notes: `Tự động ghi từ lịch định kỳ "${params.rule.title}"`,
    payerMemberId: params.rule.payer_member_id || SYSTEM_POOL_ID,
    fundId: params.rule.fund_id,
    paymentAccountId: params.rule.payment_account_id,
    originalAmount: params.rule.amount,
    originalCurrency: params.rule.currency || params.workspace.base_currency,
    exchangeRate: 1,
    baseAmount: params.rule.amount,
    splitMode: effectiveSplitMode,
    splits: effectiveSplits,
    occurredAt: today,
  });

  await updateDoc(doc(db, 'workspaces', params.workspace.id, 'recurring_rules', params.rule.id), {
    last_run_at: today,
    next_run_at: nextRun,
  });

  return {
    createdCount: 1,
    summary: `Đã ghi nhận khoản chi định kỳ "${params.rule.title}".`,
  };
}

// ==========================================
// CONTRIBUTIONS & BANK WEBHOOK RECONCILIATION
// ==========================================

export async function issueContributionCall(params: {
  workspace: Workspace;
  cycle: Cycle;
  fundId: string;
  kind: ContributionKind;
  title: string;
  baseQuotaAmount: number;
  multiplyByWeight: boolean;
  dueDate: string;
  members: WorkspaceMember[];
  actor: WorkspaceMember;
}): Promise<number> {
  const activeMembers = params.members.filter((m) => m.status === 'ACTIVE');
  const batch = writeBatch(db);
  const now = nowIso();
  let idx = 1;
  for (const m of activeMembers) {
    const reqId = generateId('creq');
    const amount = params.multiplyByWeight
      ? Math.round(params.baseQuotaAmount * m.default_weight)
      : Math.round(params.baseQuotaAmount);
    const refCode = `${params.cycle.code} M${String(idx).padStart(2, '0')}`;
    idx++;
    const req: ContributionRequest = {
      id: reqId,
      workspace_id: params.workspace.id,
      cycle_id: params.cycle.id,
      member_id: m.id,
      fund_id: params.fundId,
      kind: params.kind,
      title: params.title.trim().slice(0, 160),
      reference_code: refCode,
      expected_amount: amount,
      paid_amount: 0,
      prepaid_credit_applied: 0,
      opening_debt_added: 0,
      status: 'UNPAID',
      due_date: params.dueDate || now.slice(0, 10),
      created_at: now,
    };
    batch.set(doc(db, 'workspaces', params.workspace.id, 'contribution_requests', reqId), req);
  }
  await batch.commit();
  await appendAuditLog({
    workspaceId: params.workspace.id,
    actorMemberId: params.actor.id,
    actorName: params.actor.display_name,
    action: 'ISSUE_CONTRIBUTION_CALL',
    entityType: 'CONTRIBUTION_REQUEST',
    entityId: params.cycle.id,
    newSummary: `${params.title} (${params.kind}) cho ${activeMembers.length} thành viên`,
  });
  return activeMembers.length;
}

export async function markContributionRequestStatus(params: {
  workspace: Workspace;
  cycle: Cycle;
  req: ContributionRequest;
  newStatus: 'VERIFYING' | 'PAID';
  paidDelta?: number;
  paymentAccountId: string;
  actor: WorkspaceMember;
}): Promise<void> {
  const reqRef = doc(db, 'workspaces', params.workspace.id, 'contribution_requests', params.req.id);
  if (params.newStatus === 'VERIFYING') {
    await updateDoc(reqRef, { status: 'VERIFYING' });
    return;
  }

  const remaining = Math.max(0, params.req.expected_amount - params.req.paid_amount);
  const delta = params.paidDelta !== undefined ? Math.max(0, Math.round(params.paidDelta)) : remaining;
  const newPaid = params.req.paid_amount + delta;
  const finalStatus = newPaid >= params.req.expected_amount ? 'PAID' : 'PARTIAL';

  if (delta > 0) {
    await postLedgerTransaction({
      workspace: params.workspace,
      cycle: params.cycle,
      actorMember: params.actor,
      txType: 'CONTRIBUTION',
      title: `Thu quỹ: ${params.req.title} [${params.req.reference_code}]`,
      notes: `Xác nhận thu từ yêu cầu ${params.req.id}`,
      payerMemberId: params.req.member_id,
      fundId: params.req.fund_id,
      paymentAccountId: params.paymentAccountId,
      originalAmount: delta,
      originalCurrency: params.workspace.base_currency,
      exchangeRate: 1,
      baseAmount: delta,
      splitMode: 'NONE',
      splits: [],
      forceApproved: true,
    });
  }

  await updateDoc(reqRef, {
    paid_amount: newPaid,
    status: finalStatus,
  });
}

/**
 * Mark historical/closed-cycle contribution requests as PAID without posting
 * new CONTRIBUTION transactions into the current active cycle.
 */
export async function resolveHistoricalContributionRequests(
  workspaceId: string,
  reqIds: string[],
): Promise<number> {
  if (reqIds.length === 0) return 0;
  let updated = 0;
  const CHUNK = 400;
  for (let i = 0; i < reqIds.length; i += CHUNK) {
    const slice = reqIds.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    for (const id of slice) {
      batch.update(doc(db, 'workspaces', workspaceId, 'contribution_requests', id), {
        status: 'PAID',
      });
      updated += 1;
    }
    await batch.commit();
  }
  return updated;
}

/**
 * Bank Webhook Ingestion Simulator (SePay / Casso / payOS / CSV):
 * - Enforces external_tx_id idempotency
 * - Auto-matches reference code (e.g. "DN26 M02") against unpaid ContributionRequests
 * - Unrecognized transfers go to UNMATCHED_INCOMING for 1-to-Many manual allocation
 */
export async function ingestBankWebhook(params: {
  workspace: Workspace;
  cycle: Cycle;
  provider: WebhookProvider;
  externalTxId: string;
  amount: number;
  transferContent: string;
  senderName: string;
  paymentAccountId: string;
  contributionRequests: ContributionRequest[];
  existingUnmatched: UnmatchedIncoming[];
  actor: WorkspaceMember;
}): Promise<{ matched: boolean; duplicate?: boolean; message: string }> {
  const cleanExtId = params.externalTxId.trim().slice(0, 128);
  if (params.existingUnmatched.some((u) => u.external_tx_id === cleanExtId)) {
    return { matched: false, duplicate: true, message: `Giao dịch này đã được ghi nhận trước đó (${cleanExtId}).` };
  }

  const normalizedContent = params.transferContent.toUpperCase();
  const matchedReq = params.contributionRequests.find(
    (r) =>
      r.cycle_id === params.cycle.id &&
      r.status !== 'PAID' &&
      r.reference_code &&
      normalizedContent.includes(r.reference_code.toUpperCase()),
  );

  if (matchedReq && params.cycle.status === 'OPEN') {
    await markContributionRequestStatus({
      workspace: params.workspace,
      cycle: params.cycle,
      req: matchedReq,
      newStatus: 'PAID',
      paidDelta: Math.round(params.amount),
      paymentAccountId: params.paymentAccountId,
      actor: params.actor,
    });
    return {
      matched: true,
      message: `Đã tự động khớp mã [${matchedReq.reference_code}] và ghi nhận đóng quỹ.`,
    };
  }

  // Queue into UNMATCHED_INCOMING
  const id = generateId('unm');
  const item: UnmatchedIncoming = {
    id,
    workspace_id: params.workspace.id,
    external_tx_id: cleanExtId,
    provider: params.provider,
    amount: Math.max(1, Math.round(params.amount)),
    transfer_content: params.transferContent.trim().slice(0, 300),
    sender_name: params.senderName.trim().slice(0, 120) || 'Người chuyển ẩn danh',
    payment_account_id: params.paymentAccountId,
    status: 'UNMATCHED',
    allocated_at: '',
    created_at: nowIso(),
  };
  await setDoc(doc(db, 'workspaces', params.workspace.id, 'unmatched_incoming', id), item);
  await appendAuditLog({
    workspaceId: params.workspace.id,
    actorMemberId: params.actor.id,
    actorName: params.actor.display_name,
    action: 'INGEST_UNMATCHED_BANK_TX',
    entityType: 'UNMATCHED_INCOMING',
    entityId: id,
    newSummary: `${params.provider} · ${item.amount} · "${item.transfer_content}"`,
  });
  return {
    matched: false,
    message: `Chưa nhận diện được người gửi — đã chuyển sang mục Chờ phân loại để thủ quỹ chia cho thành viên.`,
  };
}

/**
 * 1-to-Many Treasurer Allocation for UNMATCHED_INCOMING bank transfers
 */
export async function allocateUnmatchedIncoming(params: {
  workspace: Workspace;
  cycle: Cycle;
  item: UnmatchedIncoming;
  fundId: string;
  allocations: Array<{ member_id: string; amount: number; request_id?: string }>;
  contributionRequests: ContributionRequest[];
  actor: WorkspaceMember;
}): Promise<void> {
  const sum = params.allocations.reduce((s, a) => s + Math.round(a.amount), 0);
  if (sum !== params.item.amount) {
    throw new Error(`Tổng phân bổ (${sum}) phải bằng đúng số tiền giao dịch ngân hàng (${params.item.amount}).`);
  }
  for (const alloc of params.allocations) {
    if (alloc.amount <= 0) continue;
    await postLedgerTransaction({
      workspace: params.workspace,
      cycle: params.cycle,
      actorMember: params.actor,
      txType: 'CONTRIBUTION',
      title: `Phân bổ sao kê ${params.item.provider}: ${params.item.sender_name}`,
      notes: `Ref ngân hàng ${params.item.external_tx_id} · "${params.item.transfer_content}"`,
      payerMemberId: alloc.member_id,
      fundId: params.fundId,
      paymentAccountId: params.item.payment_account_id,
      originalAmount: alloc.amount,
      originalCurrency: params.workspace.base_currency,
      exchangeRate: 1,
      baseAmount: alloc.amount,
      splitMode: 'NONE',
      splits: [],
      forceApproved: true,
    });
    if (alloc.request_id) {
      const req = params.contributionRequests.find((r) => r.id === alloc.request_id);
      if (req) {
        const newPaid = req.paid_amount + alloc.amount;
        await updateDoc(doc(db, 'workspaces', params.workspace.id, 'contribution_requests', req.id), {
          paid_amount: newPaid,
          status: newPaid >= req.expected_amount ? 'PAID' : 'PARTIAL',
        });
      }
    }
  }
  await updateDoc(doc(db, 'workspaces', params.workspace.id, 'unmatched_incoming', params.item.id), {
    status: 'ALLOCATED',
    allocated_at: nowIso(),
  });
}

// ==========================================
// CYCLE LIFECYCLE, SETTLEMENT & ROLLOVER
// ==========================================

export async function createNewCycle(params: {
  workspace: Workspace;
  name: string;
  code: string;
  settlementMode: SettlementMode;
  rolloverMode: RolloverMode;
  openingPoolBalance?: number;
  sourceCycleId?: string;
  actor: WorkspaceMember;
}): Promise<Cycle> {
  const id = generateId('cyc');
  const now = nowIso();
  const cycle: Cycle = {
    id,
    workspace_id: params.workspace.id,
    name: params.name.trim().slice(0, 120),
    code: params.code.trim().toUpperCase().slice(0, 24) || 'CYC',
    status: 'OPEN',
    settlement_mode: params.settlementMode,
    rollover_mode: params.rolloverMode,
    public_token: generateToken(16),
    privacy_masked: false,
    opening_pool_balance: Math.round(params.openingPoolBalance ?? 0),
    source_cycle_id: params.sourceCycleId || '',
    start_date: now.slice(0, 10),
    end_date: '',
    closed_at: '',
    created_at: now,
  };
  await setDoc(doc(db, 'workspaces', params.workspace.id, 'cycles', id), cycle);
  await appendAuditLog({
    workspaceId: params.workspace.id,
    actorMemberId: params.actor.id,
    actorName: params.actor.display_name,
    action: 'CREATE_CYCLE',
    entityType: 'CYCLE',
    entityId: id,
    newSummary: `${cycle.name} (${cycle.code}) · Opening Pool=${cycle.opening_pool_balance}`,
  });
  return cycle;
}

export async function updateCycleDetails(params: {
  workspaceId: string;
  cycle: Cycle;
  name: string;
  settlementMode: SettlementMode;
  rolloverMode: RolloverMode;
  endDate: string;
  actor: WorkspaceMember;
}): Promise<void> {
  if (params.cycle.status === 'CLOSED') {
    throw new Error('Kỳ quỹ đã khóa sổ không thể chỉnh sửa.');
  }
  const cleanName = params.name.trim().slice(0, 120);
  if (!cleanName) throw new Error('Tên kỳ quỹ không được để trống.');
  const path = `workspaces/${params.workspaceId}/cycles/${params.cycle.id}`;
  try {
    await updateDoc(doc(db, 'workspaces', params.workspaceId, 'cycles', params.cycle.id), {
      name: cleanName,
      settlement_mode: params.settlementMode,
      rollover_mode: params.rolloverMode,
      end_date: params.endDate.trim().slice(0, 32),
    });
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'UPDATE_CYCLE',
      entityType: 'CYCLE',
      entityId: params.cycle.id,
      oldSummary: params.cycle.name,
      newSummary: `${cleanName} (${params.settlementMode} / ${params.rolloverMode})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function transitionCycleState(params: {
  workspace: Workspace;
  cycle: Cycle;
  targetStatus: 'OPEN' | 'SETTLING' | 'CLOSED';
  billingMode?: BillingMode;
  algorithm?: SettlementAlgorithm;
  members?: WorkspaceMember[];
  transactions?: LedgerTransaction[];
  actor: WorkspaceMember;
}): Promise<void> {
  const cycleRef = doc(db, 'workspaces', params.workspace.id, 'cycles', params.cycle.id);
  const now = nowIso();

  if (params.targetStatus === 'SETTLING' && params.members && params.transactions) {
    const metrics = computeCycleMetrics(params.cycle, params.members, params.transactions);
    const plan = computeSettlementPlan({
      positions: metrics.member_positions,
      poolBalance: metrics.pool_balance,
      algorithm: params.algorithm || (params.cycle.settlement_mode === 'P2P_ONLY' ? 'P2P_MIN_TRANSFERS' : 'POOL_SETTLEMENT'),
      billingMode: params.billingMode || 'SEPARATE',
    });

    // Remove any stale PENDING settlement items for this cycle so re-opening & re-settling never duplicates them.
    // Query by workspace_id to satisfy firestore.rules `allow list: resource.data.workspace_id == workspaceId`.
    const existingSnap = await getDocs(
      query(
        collection(db, 'workspaces', params.workspace.id, 'settlement_items'),
        where('workspace_id', '==', params.workspace.id),
      ),
    );
    const batch = writeBatch(db);
    existingSnap.docs.forEach((d) => {
      const existing = d.data() as SettlementItem;
      if (existing.cycle_id === params.cycle.id && existing.status === 'PENDING') {
        batch.delete(d.ref);
      }
    });
    batch.update(cycleRef, { status: 'SETTLING' });
    plan.forEach((tr, idx) => {
      const sid = generateId('stl');
      const item: SettlementItem = {
        id: sid,
        workspace_id: params.workspace.id,
        cycle_id: params.cycle.id,
        from_member_id: tr.from_member_id,
        to_member_id: tr.to_member_id,
        amount: tr.amount,
        billing_mode: tr.billing_mode,
        algorithm: tr.algorithm,
        status: 'PENDING',
        reference_code: `${params.cycle.code} QT${String(idx + 1).padStart(2, '0')}`,
        paid_at: '',
        created_at: now,
      };
      batch.set(doc(db, 'workspaces', params.workspace.id, 'settlement_items', sid), item);
    });
    await batch.commit();
  } else if (params.targetStatus === 'OPEN') {
    await updateDoc(cycleRef, { status: 'OPEN' });
  } else if (params.targetStatus === 'CLOSED') {
    const txsForSummary =
      params.transactions ?? (await fetchCycleTransactionsOnce(params.workspace.id, params.cycle.id, false));
    const closedSummary = buildCycleSummarySnapshot(
      params.cycle,
      params.members ?? [],
      txsForSummary,
    );
    await updateDoc(cycleRef, {
      status: 'CLOSED',
      closed_at: now,
      end_date: now.slice(0, 10),
      closed_summary: closedSummary,
    });
  }

  await appendAuditLog({
    workspaceId: params.workspace.id,
    actorMemberId: params.actor.id,
    actorName: params.actor.display_name,
    action: `CYCLE_${params.targetStatus}`,
    entityType: 'CYCLE',
    entityId: params.cycle.id,
    oldSummary: `status=${params.cycle.status}`,
    newSummary: `status=${params.targetStatus}`,
  });
}

export function settlementItemHasLedgerEntry(
  item: SettlementItem,
  transactions: LedgerTransaction[],
): boolean {
  const stlMarker = `[STL:${item.id}]`;
  const refMarker = item.reference_code ? `(${item.reference_code})` : '';
  return transactions.some(
    (tx) =>
      tx.status !== 'REJECTED' &&
      (tx.notes.includes(stlMarker) ||
        (tx.cycle_id === item.cycle_id && Boolean(refMarker) && tx.notes.includes(refMarker))),
  );
}

/**
 * Returns active APPROVED transactions created via "Sync Ledger" ([STL:<item.id>])
 * that have not yet been reversed by a linked counter-entry.
 */
export function findActiveSettlementSyncTransactions(
  item: SettlementItem,
  transactions: LedgerTransaction[],
): LedgerTransaction[] {
  const stlMarker = `[STL:${item.id}]`;
  const reversedIds = new Set<string>();
  for (const tx of transactions) {
    if (tx.status !== 'REJECTED' && tx.parent_transaction_id) {
      reversedIds.add(tx.parent_transaction_id);
    }
  }
  return transactions.filter(
    (tx) =>
      tx.status === 'APPROVED' &&
      tx.notes.includes(stlMarker) &&
      !reversedIds.has(tx.id),
  );
}

export function hasReversedSettlementSync(
  item: SettlementItem,
  transactions: LedgerTransaction[],
): boolean {
  const stlMarker = `[STL:${item.id}]`;
  const undoMarker = `[UNDO_STL:${item.id}]`;
  if (transactions.some((tx) => tx.status !== 'REJECTED' && tx.notes.includes(undoMarker))) {
    return true;
  }
  const hasAnyStl = transactions.some((tx) => tx.status !== 'REJECTED' && tx.notes.includes(stlMarker));
  return hasAnyStl && findActiveSettlementSyncTransactions(item, transactions).length === 0;
}

async function postSettlementLedgerEntries(params: {
  workspace: Workspace;
  cycle: Cycle;
  item: SettlementItem;
  members: WorkspaceMember[];
  defaultFundId: string;
  defaultAccountId: string;
  actor: WorkspaceMember;
}): Promise<void> {
  const { workspace, cycle, item, members, defaultFundId, defaultAccountId, actor } = params;
  if (item.amount <= 0) return;

  const memberName = (id: string) =>
    members.find((m) => m.id === id)?.display_name || id;
  const marker = `${item.reference_code ? `(${item.reference_code}) ` : ''}[STL:${item.id}]`;

  if (item.to_member_id === SYSTEM_POOL_ID) {
    // Member pays debt into Shared Pool -> CONTRIBUTION
    await postLedgerTransaction({
      workspace,
      cycle,
      actorMember: actor,
      txType: 'CONTRIBUTION',
      title: `Thu quyết toán: ${memberName(item.from_member_id)} ➔ Quỹ chung`,
      notes: `Xác nhận lệnh quyết toán ${marker}`,
      payerMemberId: item.from_member_id,
      fundId: defaultFundId,
      paymentAccountId: defaultAccountId,
      originalAmount: item.amount,
      originalCurrency: workspace.base_currency,
      exchangeRate: 1,
      baseAmount: item.amount,
      splitMode: 'NONE',
      splits: [],
      forceApproved: true,
      allowSettling: true,
    });
  } else if (item.from_member_id === SYSTEM_POOL_ID) {
    // Shared Pool pays out surplus to Member -> paired CARRY_OVER_OUT + CARRY_OVER_IN adjustment
    const toName = memberName(item.to_member_id);
    await postLedgerTransaction({
      workspace,
      cycle,
      actorMember: actor,
      txType: 'TRANSFER',
      title: `Chi quyết toán từ Quỹ ➔ ${toName}`,
      notes: `Xác nhận chi quyết toán ${marker}`,
      payerMemberId: SYSTEM_POOL_ID,
      fundId: defaultFundId,
      paymentAccountId: defaultAccountId,
      originalAmount: item.amount,
      originalCurrency: workspace.base_currency,
      exchangeRate: 1,
      baseAmount: item.amount,
      splitMode: 'NONE',
      splits: [],
      transferTag: 'CARRY_OVER_OUT',
      forceApproved: true,
      allowSettling: true,
    });
    await postLedgerTransaction({
      workspace,
      cycle,
      actorMember: actor,
      txType: 'TRANSFER',
      title: `Điều chỉnh công nợ nhận chi quyết toán: ${toName}`,
      notes: `Điều chỉnh nhận chi quyết toán ${marker}`,
      payerMemberId: SYSTEM_POOL_ID,
      fundId: defaultFundId,
      paymentAccountId: defaultAccountId,
      originalAmount: item.amount,
      originalCurrency: workspace.base_currency,
      exchangeRate: 1,
      baseAmount: item.amount,
      splitMode: 'EXACT_AMOUNT',
      splits: [{ member_id: item.to_member_id, weight: 1, amount: -item.amount }],
      transferTag: 'CARRY_OVER_IN',
      forceApproved: true,
      allowSettling: true,
    });
  } else {
    // Direct P2P transfer between two members
    const fromName = memberName(item.from_member_id);
    const toName = memberName(item.to_member_id);
    await postLedgerTransaction({
      workspace,
      cycle,
      actorMember: actor,
      txType: 'TRANSFER',
      title: `Thanh toán quyết toán: ${fromName} ➔ ${toName}`,
      notes: `Quyết toán P2P ${marker}`,
      payerMemberId: item.from_member_id,
      fundId: defaultFundId,
      paymentAccountId: defaultAccountId,
      originalAmount: item.amount,
      originalCurrency: workspace.base_currency,
      exchangeRate: 1,
      baseAmount: item.amount,
      splitMode: 'EXACT_AMOUNT',
      splits: [
        { member_id: item.from_member_id, weight: 1, amount: item.amount },
        { member_id: item.to_member_id, weight: 1, amount: -item.amount },
      ],
      transferTag: 'CARRY_OVER_IN',
      forceApproved: true,
      allowSettling: true,
    });
  }
}

export async function confirmSettlementItemPaid(
  workspaceId: string,
  item: SettlementItem,
  actor: WorkspaceMember,
  ctx?: {
    workspace: Workspace;
    cycle: Cycle;
    members: WorkspaceMember[];
    transactions: LedgerTransaction[];
    defaultFundId: string;
    defaultAccountId: string;
  },
): Promise<void> {
  if (item.status === 'PAID') return;
  await updateDoc(doc(db, 'workspaces', workspaceId, 'settlement_items', item.id), {
    status: 'PAID',
    paid_at: nowIso(),
  });
  if (ctx && !settlementItemHasLedgerEntry(item, ctx.transactions)) {
    await postSettlementLedgerEntries({
      workspace: ctx.workspace,
      cycle: ctx.cycle,
      item,
      members: ctx.members,
      defaultFundId: ctx.defaultFundId,
      defaultAccountId: ctx.defaultAccountId,
      actor,
    });
  }
  await appendAuditLog({
    workspaceId,
    actorMemberId: actor.id,
    actorName: actor.display_name,
    action: 'CONFIRM_SETTLEMENT_PAID',
    entityType: 'SETTLEMENT_ITEM',
    entityId: item.id,
    newSummary: `${item.from_member_id} -> ${item.to_member_id}: ${item.amount}`,
  });
}

export async function syncPaidSettlementToLedger(params: {
  workspace: Workspace;
  cycle: Cycle;
  item: SettlementItem;
  members: WorkspaceMember[];
  transactions: LedgerTransaction[];
  defaultFundId: string;
  defaultAccountId: string;
  actor: WorkspaceMember;
}): Promise<boolean> {
  if (params.item.status !== 'PAID') return false;
  if (settlementItemHasLedgerEntry(params.item, params.transactions)) return false;
  await postSettlementLedgerEntries(params);
  return true;
}

/**
 * Reverses mistaken ledger entries created by `syncPaidSettlementToLedger` ([STL:<id>]),
 * preserving immutable ledger history while restoring exact pool & member balances.
 */
export async function undoPaidSettlementSync(params: {
  workspace: Workspace;
  cycle: Cycle;
  cycles?: Cycle[];
  item: SettlementItem;
  transactions: LedgerTransaction[];
  actor: WorkspaceMember;
}): Promise<{ reversedCount: number; pendingApproval: boolean }> {
  const activeSynced = findActiveSettlementSyncTransactions(params.item, params.transactions);
  if (activeSynced.length === 0) {
    return { reversedCount: 0, pendingApproval: false };
  }

  const canForceApprove = !(
    params.workspace.mode === 'ORGANIZATION' &&
    params.workspace.approval_required &&
    (params.workspace.member_uids?.length ?? 0) > 1
  );
  const undoMarker = `[UNDO_STL:${params.item.id}]`;
  let reversedCount = 0;

  // Group by target cycle so SETTLING cycles with CONTRIBUTION refunds are handled cleanly
  const byCycle = new Map<string, LedgerTransaction[]>();
  for (const tx of activeSynced) {
    const arr = byCycle.get(tx.cycle_id) || [];
    arr.push(tx);
    byCycle.set(tx.cycle_id, arr);
  }

  for (const [targetCycleId, txs] of byCycle.entries()) {
    const targetCycle =
      params.cycles?.find((c) => c.id === targetCycleId) ||
      (params.cycle.id === targetCycleId ? params.cycle : undefined);
    if (!targetCycle) {
      throw new Error('Không tìm thấy kỳ quỹ chứa bút toán cần hoàn tác.');
    }
    if (targetCycle.status === 'CLOSED') {
      throw new Error(
        `Kỳ "${targetCycle.name}" đã đóng sổ nên không thể tự hoàn tác. Vui lòng tạo giao dịch điều chỉnh ở kỳ đang mở.`,
      );
    }

    const needsTempOpen =
      targetCycle.status === 'SETTLING' && txs.some((t) => t.tx_type === 'CONTRIBUTION');
    const cycleRef = doc(db, 'workspaces', params.workspace.id, 'cycles', targetCycle.id);

    if (needsTempOpen) {
      await updateDoc(cycleRef, { status: 'OPEN' });
    }

    try {
      const effectiveCycle: Cycle = needsTempOpen
        ? { ...targetCycle, status: 'OPEN' }
        : targetCycle;

      for (const tx of txs) {
        if (tx.tx_type === 'CONTRIBUTION') {
          await postLedgerTransaction({
            workspace: params.workspace,
            cycle: effectiveCycle,
            actorMember: params.actor,
            txType: 'REFUND',
            title: `Hoàn tác ghi sổ: ${tx.title}`,
            notes: `Hoàn tác lệnh quyết toán ghi nhầm ${undoMarker}`,
            payerMemberId: tx.payer_member_id,
            fundId: tx.fund_id,
            paymentAccountId: tx.payment_account_id,
            originalAmount: tx.original_amount,
            originalCurrency: tx.original_currency,
            exchangeRate: tx.exchange_rate || 1,
            baseAmount: tx.base_amount,
            splitMode: 'NONE',
            splits: [],
            parentTransactionId: tx.id,
            forceApproved: canForceApprove,
          });
          reversedCount += 1;
        } else if (tx.tx_type === 'TRANSFER' && tx.transfer_tag === 'CARRY_OVER_OUT') {
          const toLabel = tx.title.replace(/^Chi quyết toán từ Quỹ\s*➔\s*/i, '').trim();
          await postLedgerTransaction({
            workspace: params.workspace,
            cycle: effectiveCycle,
            actorMember: params.actor,
            txType: 'TRANSFER',
            title: `Hoàn tác chi quyết toán: ${toLabel}`,
            notes: `Hoàn tác chi quyết toán ghi nhầm ${undoMarker}`,
            payerMemberId: SYSTEM_POOL_ID,
            fundId: tx.fund_id,
            paymentAccountId: tx.payment_account_id,
            originalAmount: tx.original_amount,
            originalCurrency: tx.original_currency,
            exchangeRate: tx.exchange_rate || 1,
            baseAmount: tx.base_amount,
            splitMode: 'NONE',
            splits: [],
            parentTransactionId: tx.id,
            transferTag: 'CARRY_OVER_OUT',
            forceApproved: canForceApprove,
            allowSettling: true,
          });
          reversedCount += 1;
        } else if (tx.tx_type === 'TRANSFER' && tx.transfer_tag === 'CARRY_OVER_IN') {
          await postLedgerTransaction({
            workspace: params.workspace,
            cycle: effectiveCycle,
            actorMember: params.actor,
            txType: 'TRANSFER',
            title: `Hoàn tác ghi sổ: ${tx.title}`,
            notes: `Hoàn tác công nợ quyết toán ghi nhầm ${undoMarker}`,
            payerMemberId: tx.payer_member_id,
            fundId: tx.fund_id,
            paymentAccountId: tx.payment_account_id,
            originalAmount: tx.original_amount,
            originalCurrency: tx.original_currency,
            exchangeRate: tx.exchange_rate || 1,
            baseAmount: tx.base_amount,
            splitMode: tx.splits.length > 0 ? 'EXACT_AMOUNT' : 'NONE',
            splits: tx.splits.map((s) => ({
              member_id: s.member_id,
              weight: s.weight,
              amount: -Math.round(s.amount),
            })),
            parentTransactionId: tx.id,
            transferTag: 'CARRY_OVER_IN',
            forceApproved: canForceApprove,
            allowSettling: true,
          });
          reversedCount += 1;
        }
      }
    } finally {
      if (needsTempOpen) {
        await updateDoc(cycleRef, { status: 'SETTLING' });
      }
    }
  }

  await appendAuditLog({
    workspaceId: params.workspace.id,
    actorMemberId: params.actor.id,
    actorName: params.actor.display_name,
    action: 'UNDO_SETTLEMENT_SYNC',
    entityType: 'SETTLEMENT_ITEM',
    entityId: params.item.id,
    newSummary: `Reversed ${reversedCount} ledger entry(ies) for ${params.item.from_member_id} -> ${params.item.to_member_id} (${params.item.amount})`,
  });

  return { reversedCount, pendingApproval: !canForceApprove };
}

export async function deleteSettlementItem(
  workspaceId: string,
  itemId: string,
): Promise<void> {
  await deleteDoc(doc(db, 'workspaces', workspaceId, 'settlement_items', itemId));
}

export async function syncCycleOpeningBalance(params: {
  workspace: Workspace;
  cycle: Cycle;
  sourceCycle: Cycle;
  members: WorkspaceMember[];
  transactions: LedgerTransaction[];
  defaultFundId: string;
  defaultAccountId: string;
  actor: WorkspaceMember;
}): Promise<void> {
  const { workspace, cycle, sourceCycle, members, transactions, defaultFundId, defaultAccountId, actor } = params;
  const prevMetrics = computeCycleMetrics(sourceCycle, members, transactions);
  const openingPool = Math.max(0, prevMetrics.pool_balance);

  await updateDoc(doc(db, 'workspaces', workspace.id, 'cycles', cycle.id), {
    opening_pool_balance: Math.round(openingPool),
  });

  const carrySplits: TransactionSplit[] = prevMetrics.member_positions
    .filter((p) => p.net_position !== 0)
    .map((p) => ({ member_id: p.member_id, weight: 1, amount: p.net_position }));

  const alreadyHasMemberCarry = transactions.some(
    (tx) =>
      tx.status !== 'REJECTED' &&
      tx.cycle_id === cycle.id &&
      tx.transfer_tag === 'CARRY_OVER_IN' &&
      tx.title.startsWith('Kết chuyển số dư thành viên'),
  );

  if (carrySplits.length > 0 && !alreadyHasMemberCarry) {
    await postLedgerTransaction({
      workspace,
      cycle,
      actorMember: actor,
      txType: 'TRANSFER',
      title: `Kết chuyển số dư thành viên từ ${sourceCycle.name}`,
      notes: `Đồng bộ số dư đầu kỳ & công nợ thành viên từ ${sourceCycle.code}`,
      payerMemberId: SYSTEM_POOL_ID,
      fundId: defaultFundId,
      paymentAccountId: defaultAccountId,
      originalAmount: openingPool,
      originalCurrency: workspace.base_currency,
      exchangeRate: 1,
      baseAmount: openingPool,
      splitMode: 'EXACT_AMOUNT',
      splits: carrySplits,
      transferTag: 'CARRY_OVER_IN',
      forceApproved: true,
      allowSettling: true,
    });
  }
}

/**
 * Execute Inter-Cycle Rollover (FULL_ROLLOVER, POOL_ONLY_ROLLOVER, PARTIAL_ROLLOVER):
 * Creates paired double-entry CARRY_OVER_OUT (Cycle N) and CARRY_OVER_IN (Cycle N+1),
 * closes Cycle N, creates Cycle N+1 with Opening Pool Balance & carry-forward credits/debts,
 * and logs unpaid exiting debtors in Overdue Debt Registry.
 */
export async function executeInterCycleRollover(params: {
  workspace: Workspace;
  sourceCycle: Cycle;
  nextCycleName: string;
  nextCycleCode: string;
  rolloverMode: RolloverMode;
  exitingMemberIds: string[];
  members: WorkspaceMember[];
  transactions: LedgerTransaction[];
  settlementItems: SettlementItem[];
  defaultFundId: string;
  defaultAccountId: string;
  actor: WorkspaceMember;
}): Promise<Cycle> {
  const metrics = computeCycleMetrics(params.sourceCycle, params.members, params.transactions);
  const nextPoolOpening = Math.max(0, metrics.pool_balance);

  // 1. Create Cycle N+1 (OPEN)
  const nextCycle = await createNewCycle({
    workspace: params.workspace,
    name: params.nextCycleName,
    code: params.nextCycleCode,
    settlementMode: params.sourceCycle.settlement_mode,
    rolloverMode: params.rolloverMode,
    openingPoolBalance: nextPoolOpening,
    sourceCycleId: params.sourceCycle.id,
    actor: params.actor,
  });

  // 2. Post CARRY_OVER_OUT in Cycle N if pool balance > 0
  let carryOutTx: LedgerTransaction | null = null;
  if (nextPoolOpening > 0) {
    carryOutTx = await postLedgerTransaction({
      workspace: params.workspace,
      cycle: params.sourceCycle,
      actorMember: params.actor,
      txType: 'TRANSFER',
      title: `Chuyển số dư quỹ sang ${nextCycle.name}`,
      notes:
        params.rolloverMode === 'FULL_ROLLOVER'
          ? 'Chuyển toàn bộ số dư'
          : params.rolloverMode === 'POOL_ONLY_ROLLOVER'
            ? 'Chỉ chuyển số dư quỹ chung'
            : 'Chuyển một phần số dư',
      payerMemberId: SYSTEM_POOL_ID,
      fundId: params.defaultFundId,
      paymentAccountId: params.defaultAccountId,
      originalAmount: nextPoolOpening,
      originalCurrency: params.workspace.base_currency,
      exchangeRate: 1,
      baseAmount: nextPoolOpening,
      splitMode: 'NONE',
      splits: [],
      transferTag: 'CARRY_OVER_OUT',
      forceApproved: true,
    });
  }

  // 3. Determine per-member carry-over splits & Overdue Debt Registry
  const carrySplits: TransactionSplit[] = [];
  const exitingSet = new Set(params.exitingMemberIds);

  for (const pos of metrics.member_positions) {
    const isExiting = exitingSet.has(pos.member_id);
    if (params.rolloverMode === 'FULL_ROLLOVER' && !isExiting && pos.net_position !== 0) {
      carrySplits.push({ member_id: pos.member_id, weight: 1, amount: pos.net_position });
    } else if (params.rolloverMode === 'PARTIAL_ROLLOVER') {
      if (!isExiting && pos.member_kind === 'REAL' && pos.net_position !== 0) {
        carrySplits.push({ member_id: pos.member_id, weight: 1, amount: pos.net_position });
      }
    }
    // Exiting debtor with unpaid balance -> record in global Overdue Debt Registry
    if (isExiting && pos.net_position < 0) {
      const debtId = generateId('dbt');
      const debt: OverdueDebt = {
        id: debtId,
        workspace_id: params.workspace.id,
        source_cycle_id: params.sourceCycle.id,
        member_id: pos.member_id,
        member_name: pos.display_name,
        amount: Math.abs(pos.net_position),
        status: 'OPEN',
        settled_at: '',
        created_at: nowIso(),
      };
      await setDoc(doc(db, 'workspaces', params.workspace.id, 'overdue_debts', debtId), debt);
    }
  }

  // 4. Post CARRY_OVER_IN in Cycle N+1
  if (nextPoolOpening > 0 || carrySplits.length > 0) {
    await postLedgerTransaction({
      workspace: params.workspace,
      cycle: nextCycle,
      actorMember: params.actor,
      txType: 'TRANSFER',
      title: `Nhận kết chuyển đầu kỳ từ ${params.sourceCycle.name}`,
      notes:
        params.rolloverMode === 'FULL_ROLLOVER'
          ? 'Chuyển toàn bộ số dư'
          : params.rolloverMode === 'POOL_ONLY_ROLLOVER'
            ? 'Chỉ chuyển số dư quỹ chung'
            : 'Chuyển một phần số dư',
      payerMemberId: SYSTEM_POOL_ID,
      fundId: params.defaultFundId,
      paymentAccountId: params.defaultAccountId,
      originalAmount: nextPoolOpening,
      originalCurrency: params.workspace.base_currency,
      exchangeRate: 1,
      baseAmount: nextPoolOpening,
      splitMode: 'NONE',
      splits: carrySplits,
      transferTag: 'CARRY_OVER_IN',
      forceApproved: true,
    });
  }

  // 5. Mark remaining PENDING settlement items as ROLLED_OVER and hard-close Cycle N
  const batch = writeBatch(db);
  for (const st of params.settlementItems) {
    if (st.cycle_id === params.sourceCycle.id && st.status === 'PENDING') {
      batch.update(doc(db, 'workspaces', params.workspace.id, 'settlement_items', st.id), {
        status: 'ROLLED_OVER',
      });
    }
  }
  const finalSourceTxs = carryOutTx ? [...params.transactions, carryOutTx] : params.transactions;
  const closedSummary = buildCycleSummarySnapshot(params.sourceCycle, params.members, finalSourceTxs);
  const closeNow = nowIso();
  batch.update(doc(db, 'workspaces', params.workspace.id, 'cycles', params.sourceCycle.id), {
    status: 'CLOSED',
    closed_at: closeNow,
    end_date: closeNow.slice(0, 10),
    closed_summary: closedSummary,
  });
  await batch.commit();

  await appendAuditLog({
    workspaceId: params.workspace.id,
    actorMemberId: params.actor.id,
    actorName: params.actor.display_name,
    action: 'EXECUTE_CYCLE_ROLLOVER',
    entityType: 'CYCLE',
    entityId: params.sourceCycle.id,
    oldSummary: `${params.sourceCycle.name} -> CLOSED`,
    newSummary: `${nextCycle.name} (${params.rolloverMode}, openingPool=${nextPoolOpening})`,
  });

  return nextCycle;
}

export async function settleOverdueDebt(
  workspaceId: string,
  debt: OverdueDebt,
  actor: WorkspaceMember,
): Promise<void> {
  await updateDoc(doc(db, 'workspaces', workspaceId, 'overdue_debts', debt.id), {
    status: 'SETTLED',
    settled_at: nowIso(),
  });
  await appendAuditLog({
    workspaceId,
    actorMemberId: actor.id,
    actorName: actor.display_name,
    action: 'SETTLE_OVERDUE_DEBT',
    entityType: 'OVERDUE_DEBT',
    entityId: debt.id,
    newSummary: `${debt.member_name} đã tất toán ${debt.amount}`,
  });
}

// ==========================================
// OFFLINE INDEXEDDB SYNC & QUARANTINE
// ==========================================

export async function flushOfflineQueueToServer(params: {
  workspace: Workspace;
  cycles: Cycle[];
  queue: OfflineQueuedTx[];
  actor: WorkspaceMember;
}): Promise<{ synced: number; quarantined: number }> {
  let synced = 0;
  let quarantined = 0;

  for (const item of params.queue) {
    if (item.workspace_id !== params.workspace.id) continue;
    const targetCycle = params.cycles.find((c) => c.id === item.cycle_id);

    if (!targetCycle || targetCycle.status !== 'OPEN') {
      // SYNC_CONFLICT -> Quarantine!
      const qId = generateId('qnt');
      const qDoc: SyncQuarantine = {
        id: qId,
        workspace_id: params.workspace.id,
        target_cycle_id: item.cycle_id,
        client_tx_id: item.client_tx_id,
        title: item.title.slice(0, 200),
        tx_type: item.tx_type,
        base_amount: Math.round(item.base_amount),
        payer_member_id: item.payer_member_id,
        fund_id: item.fund_id,
        payment_account_id: item.payment_account_id,
        reason: targetCycle
          ? `Kỳ quỹ đã ${targetCycle.status === 'CLOSED' ? 'khóa sổ' : 'chuyển sang quyết toán'} trong lúc thiết bị mất mạng.`
          : 'Kỳ quỹ không còn tồn tại trong lúc thiết bị mất mạng.',
        status: 'QUARANTINED',
        created_at: nowIso(),
      };
      await setDoc(doc(db, 'workspaces', params.workspace.id, 'sync_quarantine', qId), qDoc);
      await appendAuditLog({
        workspaceId: params.workspace.id,
        actorMemberId: params.actor.id,
        actorName: params.actor.display_name,
        action: 'SYNC_CONFLICT_QUARANTINED',
        entityType: 'SYNC_QUARANTINE',
        entityId: qId,
        newSummary: `${item.title} (${item.base_amount}) -> cách ly do kỳ đã khóa`,
      });
      await removeOfflineTx(item.client_tx_id);
      quarantined++;
    } else {
      await postLedgerTransaction({
        workspace: params.workspace,
        cycle: targetCycle,
        actorMember: params.actor,
        txType: item.tx_type,
        title: item.title,
        notes: `${item.notes ? item.notes + ' · ' : ''}Đồng bộ từ giao dịch lưu tạm khi mất mạng`,
        payerMemberId: item.payer_member_id,
        fundId: item.fund_id,
        paymentAccountId: item.payment_account_id,
        originalAmount: item.original_amount,
        originalCurrency: item.original_currency,
        exchangeRate: item.exchange_rate,
        baseAmount: item.base_amount,
        splitMode: item.split_mode,
        splits: item.splits,
        eInvoiceTaxCode: item.e_invoice_tax_code,
        eInvoiceNumber: item.e_invoice_number,
        receiptFilename: item.receipt_filename,
        occurredAt: item.occurred_at,
      });
      await removeOfflineTx(item.client_tx_id);
      synced++;
    }
  }
  return { synced, quarantined };
}

export async function resolveQuarantinedItem(params: {
  workspace: Workspace;
  quarantined: SyncQuarantine;
  action: 'MOVE_TO_CYCLE' | 'DISCARD';
  targetOpenCycle?: Cycle;
  members: WorkspaceMember[];
  actor: WorkspaceMember;
}): Promise<void> {
  if (params.action === 'MOVE_TO_CYCLE' && params.targetOpenCycle) {
    const activeMembers = params.members.filter((m) => m.status === 'ACTIVE');
    const splitRes =
      params.quarantined.tx_type === 'EXPENSE'
        ? calculateSplits({
            baseAmount: params.quarantined.base_amount,
            mode: 'EQUAL',
            payerMemberId: params.quarantined.payer_member_id,
            beneficiaries: activeMembers.map((m) => ({ member_id: m.id })),
          })
        : { splits: [] };

    await postLedgerTransaction({
      workspace: params.workspace,
      cycle: params.targetOpenCycle,
      actorMember: params.actor,
      txType: (params.quarantined.tx_type as TxType) || 'EXPENSE',
      title: params.quarantined.title,
      notes: `Chuyển từ giao dịch lưu tạm khi kỳ cũ đã khóa`,
      payerMemberId: params.quarantined.payer_member_id,
      fundId: params.quarantined.fund_id,
      paymentAccountId: params.quarantined.payment_account_id,
      originalAmount: params.quarantined.base_amount,
      originalCurrency: params.workspace.base_currency,
      exchangeRate: 1,
      baseAmount: params.quarantined.base_amount,
      splitMode: params.quarantined.tx_type === 'EXPENSE' ? 'EQUAL' : 'NONE',
      splits: splitRes.splits,
    });
    await updateDoc(doc(db, 'workspaces', params.workspace.id, 'sync_quarantine', params.quarantined.id), {
      status: 'MOVED',
    });
  } else {
    await updateDoc(doc(db, 'workspaces', params.workspace.id, 'sync_quarantine', params.quarantined.id), {
      status: 'DISCARDED',
    });
  }
}

// ==========================================
// PUBLIC PROJECTION (ZALO MAGIC LINK) & SELF-CLAIM
// ==========================================

export async function publishPublicCycleProjection(params: {
  workspace: Workspace;
  cycle: Cycle;
  members: WorkspaceMember[];
  accounts: PaymentAccount[];
  transactions: LedgerTransaction[];
  contributionRequests: ContributionRequest[];
  settlementItems?: SettlementItem[];
  privacyMasked?: boolean;
}): Promise<PublicCycleProjection> {
  const masked = params.privacyMasked ?? params.cycle.privacy_masked;
  if (masked !== params.cycle.privacy_masked && params.cycle.status !== 'CLOSED') {
    await updateDoc(doc(db, 'workspaces', params.workspace.id, 'cycles', params.cycle.id), {
      privacy_masked: masked,
    });
  }

  const metrics = computeCycleMetrics(params.cycle, params.members, params.transactions);
  const bankAcc = params.accounts.find((a) => a.account_type === 'BANK') || params.accounts[0];
  const memberMap = new Map(params.members.map((m) => [m.id, m]));
  const formatPublicMemberName = (memberId: string, fallback = 'Thành viên'): string => {
    if (memberId === SYSTEM_POOL_ID) return 'Quỹ chung';
    const raw = memberMap.get(memberId)?.display_name || fallback;
    return masked ? maskMemberName(raw) : raw;
  };
  const redactPublicTitle = (title: string): string => {
    if (!masked || !title) return title;
    let out = title;
    for (const m of params.members) {
      const name = (m.display_name || '').trim();
      if (name.length >= 3 && out.toLowerCase().includes(name.toLowerCase())) {
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        out = out.replace(new RegExp(escaped, 'gi'), maskMemberName(name));
      }
    }
    return out;
  };

  const membersSummary = await Promise.all(
    metrics.member_positions.slice(0, 50).map(async (pos) => {
      const m = memberMap.get(pos.member_id);
      const req = params.contributionRequests.find(
        (r) => r.cycle_id === params.cycle.id && r.member_id === pos.member_id,
      );
      const claimTokenHash = m?.claim_token ? await hashClaimToken(m.claim_token) : '';
      const bankBin = masked ? '' : (m?.payment_bank_bin || '').trim();
      const accountNo = masked ? '' : (m?.payment_account_no || '').trim();
      const rawHolder = masked ? '' : (m?.payment_account_name || '').trim();
      return {
        member_id: pos.member_id,
        display_name: masked ? maskMemberName(pos.display_name) : pos.display_name,
        member_kind: pos.member_kind,
        default_weight: pos.default_weight,
        sponsored_by_member_id: pos.sponsored_by_member_id,
        claim_token_hash: claimTokenHash,
        ...(claimTokenHash
          ? { claim_role: (m?.base_role === 'VIEWER' ? 'VIEWER' : 'MEMBER') as 'MEMBER' | 'VIEWER' }
          : {}),
        contributions_paid: pos.contributions_paid,
        p2p_paid: pos.p2p_expenses_paid,
        expense_shares: pos.expense_shares,
        unsettled_advances: pos.unsettled_advances,
        net_position: pos.net_position,
        reference_code: req?.reference_code || `${params.cycle.code} ${pos.member_id.slice(-4).toUpperCase()}`,
        payment_bank_bin: bankBin,
        payment_bank_name: bankBin ? findBankByBin(bankBin)?.name || '' : '',
        payment_account_no: accountNo,
        payment_account_name: rawHolder,
      };
    }),
  );

  const recentTxs = params.transactions
    .filter((t) => t.cycle_id === params.cycle.id && t.status === 'APPROVED')
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at) || b.server_seq - a.server_seq)
    .slice(0, 40)
    .map((t) => {
      const splits = (t.splits || [])
        .filter((s) => s.amount > 0)
        .slice(0, 25)
        .map((s) => ({
          name: formatPublicMemberName(s.member_id),
          amount: Math.round(s.amount),
        }));
      return {
        id: t.id,
        server_seq: t.server_seq,
        tx_type: t.tx_type,
        title: redactPublicTitle(t.title),
        payer_name: formatPublicMemberName(t.payer_member_id),
        base_amount: t.base_amount,
        occurred_at: t.occurred_at,
        ...(splits.length > 0 ? { splits } : {}),
      };
    });

  const cycleSettlements = (params.settlementItems || []).filter((s) => s.cycle_id === params.cycle.id);
  const settlementTransfers =
    cycleSettlements.length > 0
      ? cycleSettlements.slice(0, 40).map((s) => ({
          from_member_id: s.from_member_id,
          to_member_id: s.to_member_id,
          from_name: formatPublicMemberName(s.from_member_id),
          to_name: formatPublicMemberName(s.to_member_id),
          amount: Math.round(s.amount),
          status: s.status,
        }))
      : computeSettlementPlan({
          positions: metrics.member_positions,
          poolBalance: metrics.pool_balance,
          algorithm:
            params.cycle.settlement_mode === 'P2P_ONLY' ? 'P2P_MIN_TRANSFERS' : 'POOL_SETTLEMENT',
          billingMode: 'SEPARATE',
        })
          .slice(0, 40)
          .map((tr) => ({
            from_member_id: tr.from_member_id,
            to_member_id: tr.to_member_id,
            from_name: formatPublicMemberName(tr.from_member_id),
            to_name: formatPublicMemberName(tr.to_member_id),
            amount: Math.round(tr.amount),
            status: 'PENDING' as const,
          }));

  const rawFundHolder = (bankAcc?.account_holder || '').trim();
  const projection: PublicCycleProjection = {
    public_token: params.cycle.public_token,
    workspace_id: params.workspace.id,
    workspace_name: params.workspace.name,
    workspace_mode: params.workspace.mode,
    cycle_id: params.cycle.id,
    cycle_name: params.cycle.name,
    cycle_code: params.cycle.code,
    cycle_status: params.cycle.status,
    base_currency: params.workspace.base_currency,
    privacy_masked: masked,
    pool_balance: Math.round(metrics.pool_balance),
    total_contributions: Math.max(0, Math.round(metrics.total_contributions)),
    total_expenses: Math.max(0, Math.round(metrics.total_expenses)),
    bank_bin: bankAcc?.bank_bin || '',
    bank_name: bankAcc?.bank_name || '',
    account_number: bankAcc?.account_number || '',
    account_holder: masked && rawFundHolder ? maskMemberName(rawFundHolder) : rawFundHolder,
    members_summary: membersSummary,
    recent_transactions: recentTxs,
    settlement_transfers: settlementTransfers,
    updated_at: nowIso(),
  };

  await setDoc(doc(db, 'public_cycles', params.cycle.public_token), projection);
  return projection;
}

export async function fetchPublicCycle(publicToken: string): Promise<PublicCycleProjection | null> {
  const snap = await getDoc(doc(db, 'public_cycles', publicToken));
  if (!snap.exists()) return null;
  return snap.data() as PublicCycleProjection;
}

export async function claimVirtualMemberViaMagicLink(params: {
  workspaceId: string;
  memberId: string;
  claimToken: string;
  targetRole?: 'MEMBER' | 'VIEWER';
}): Promise<void> {
  const uid = requireUid();
  const cleanToken = params.claimToken.trim();
  if (cleanToken.length < 12) {
    throw new Error('Mã xác thực liên kết tài khoản không hợp lệ.');
  }
  const safeRole: 'MEMBER' | 'VIEWER' = params.targetRole === 'VIEWER' ? 'VIEWER' : 'MEMBER';
  const batch = writeBatch(db);
  batch.update(doc(db, 'workspaces', params.workspaceId, 'members', params.memberId), {
    user_id: uid,
    member_kind: 'REAL',
    claim_token: '',
    claimed_with_token: cleanToken,
  });
  batch.delete(doc(db, 'workspaces', params.workspaceId, 'member_secrets', params.memberId));
  batch.update(doc(db, 'workspaces', params.workspaceId), {
    member_uids: arrayUnion(uid),
    [`member_roles.${uid}`]: safeRole,
    last_claimed_member_id: params.memberId,
    updated_at: nowIso(),
  });
  await batch.commit();

  // Inherit personal payout bank info from /users/{uid} if the claimed member record has none yet
  try {
    const [userSnap, memSnap] = await Promise.all([
      getDoc(doc(db, 'users', uid)),
      getDoc(doc(db, 'workspaces', params.workspaceId, 'members', params.memberId)),
    ]);
    if (userSnap.exists() && memSnap.exists()) {
      const prof = userSnap.data() as UserProfile;
      const mem = memSnap.data() as WorkspaceMember;
      if (prof.payment_account_no && !mem.payment_account_no) {
        await updateDoc(doc(db, 'workspaces', params.workspaceId, 'members', params.memberId), {
          payment_bank_bin: (prof.payment_bank_bin || '').trim().slice(0, 16),
          payment_account_no: prof.payment_account_no.trim().slice(0, 32),
          payment_account_name: (prof.payment_account_name || prof.display_name || mem.display_name)
            .trim()
            .toUpperCase()
            .slice(0, 120),
        });
      }
    }
  } catch {
    // Non-fatal payout inheritance
  }
}

// ==========================================
// QUICK JOIN VIA QR CODE DEEP-LINK (JOIN TOKEN)
// ==========================================

export function buildWorkspaceJoinUrl(joinToken: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://fundhub.app';
  return `${origin}/join/${encodeURIComponent(joinToken)}`;
}

export async function fetchWorkspaceInvite(joinToken: string): Promise<WorkspaceInvite | null> {
  const clean = joinToken.trim();
  if (!/^[a-zA-Z0-9_-]{12,64}$/.test(clean)) return null;
  const path = `workspace_invites/${clean}`;
  try {
    const snap = await getDoc(doc(db, 'workspace_invites', clean));
    if (!snap.exists()) return null;
    return snap.data() as WorkspaceInvite;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function ensureWorkspaceJoinInvite(params: {
  workspace: Workspace;
  activeMemberCount: number;
  actor: WorkspaceMember;
  defaultRole?: 'MEMBER' | 'VIEWER';
}): Promise<WorkspaceInvite> {
  if (params.workspace.mode === 'PERSONAL') {
    throw new Error('Quỹ cá nhân không hỗ trợ mã QR mời tham gia.');
  }
  const now = nowIso();
  const safeMemberCount = Math.max(1, Math.min(500, Math.round(params.activeMemberCount || 1)));
  const safeInviter = (params.actor.display_name || 'Quản trị quỹ').trim().slice(0, 120) || 'Quản trị quỹ';

  if (params.workspace.join_token && /^[a-zA-Z0-9_-]{12,64}$/.test(params.workspace.join_token)) {
    const existingRef = doc(db, 'workspace_invites', params.workspace.join_token);
    const existingSnap = await getDoc(existingRef);
    if (existingSnap.exists()) {
      const existing = existingSnap.data() as WorkspaceInvite;
      if (
        existing.workspace_name !== params.workspace.name ||
        existing.member_count !== safeMemberCount
      ) {
        try {
          await updateDoc(existingRef, {
            workspace_name: params.workspace.name.trim().slice(0, 120),
            member_count: safeMemberCount,
            updated_at: now,
          });
          return {
            ...existing,
            workspace_name: params.workspace.name.trim().slice(0, 120),
            member_count: safeMemberCount,
            updated_at: now,
          };
        } catch {
          return existing;
        }
      }
      return existing;
    }
  }

  const token = generateToken(20);
  const invite: WorkspaceInvite = {
    join_token: token,
    workspace_id: params.workspace.id,
    workspace_name: params.workspace.name.trim().slice(0, 120),
    workspace_mode: params.workspace.mode,
    base_currency: params.workspace.base_currency,
    default_role: params.defaultRole || 'MEMBER',
    inviter_name: safeInviter,
    member_count: safeMemberCount,
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const path = `workspace_invites/${token}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'workspace_invites', token), invite);
    batch.update(doc(db, 'workspaces', params.workspace.id), {
      join_token: token,
      updated_at: now,
    });
    await batch.commit();
    return invite;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateWorkspaceJoinInvite(params: {
  joinToken: string;
  defaultRole?: 'MEMBER' | 'VIEWER';
  isActive?: boolean;
}): Promise<void> {
  const clean = params.joinToken.trim();
  const path = `workspace_invites/${clean}`;
  const patch: Record<string, unknown> = { updated_at: nowIso() };
  if (params.defaultRole) patch.default_role = params.defaultRole;
  if (typeof params.isActive === 'boolean') patch.is_active = params.isActive;
  try {
    await updateDoc(doc(db, 'workspace_invites', clean), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function rotateWorkspaceJoinToken(params: {
  workspace: Workspace;
  oldToken?: string;
  defaultRole: 'MEMBER' | 'VIEWER';
  activeMemberCount: number;
  actor: WorkspaceMember;
}): Promise<WorkspaceInvite> {
  if (params.workspace.mode === 'PERSONAL') {
    throw new Error('Quỹ cá nhân không hỗ trợ mã QR mời tham gia.');
  }
  const now = nowIso();
  const nextToken = generateToken(20);
  const safeMemberCount = Math.max(1, Math.min(500, Math.round(params.activeMemberCount || 1)));
  const safeInviter = (params.actor.display_name || 'Quản trị quỹ').trim().slice(0, 120) || 'Quản trị quỹ';

  const invite: WorkspaceInvite = {
    join_token: nextToken,
    workspace_id: params.workspace.id,
    workspace_name: params.workspace.name.trim().slice(0, 120),
    workspace_mode: params.workspace.mode,
    base_currency: params.workspace.base_currency,
    default_role: params.defaultRole,
    inviter_name: safeInviter,
    member_count: safeMemberCount,
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const path = `workspace_invites/${nextToken}`;
  try {
    let oldExists = false;
    const cleanOld = (params.oldToken || params.workspace.join_token || '').trim();
    if (cleanOld && /^[a-zA-Z0-9_-]{12,64}$/.test(cleanOld)) {
      const oldSnap = await getDoc(doc(db, 'workspace_invites', cleanOld));
      oldExists = oldSnap.exists();
    }

    const batch = writeBatch(db);
    if (oldExists && cleanOld) {
      batch.update(doc(db, 'workspace_invites', cleanOld), {
        is_active: false,
        updated_at: now,
      });
    }
    batch.set(doc(db, 'workspace_invites', nextToken), invite);
    batch.update(doc(db, 'workspaces', params.workspace.id), {
      join_token: nextToken,
      updated_at: now,
    });
    await batch.commit();

    try {
      await appendAuditLog({
        workspaceId: params.workspace.id,
        actorMemberId: params.actor.id,
        actorName: params.actor.display_name,
        action: 'ROTATE_JOIN_TOKEN',
        entityType: 'WORKSPACE',
        entityId: params.workspace.id,
        newSummary: `Đổi mã QR mời tham gia mới (${params.defaultRole})`,
      });
    } catch {
      // Non-fatal audit log
    }
    return invite;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function joinWorkspaceViaToken(params: {
  joinToken: string;
  displayName: string;
  email?: string;
  avatarUrl?: string;
  userProfile?: UserProfile | null;
}): Promise<{ workspaceId: string; memberId: string; role: 'MEMBER' | 'VIEWER' }> {
  const uid = requireUid();
  const cleanToken = params.joinToken.trim();
  if (!/^[a-zA-Z0-9_-]{12,64}$/.test(cleanToken)) {
    throw new Error('Mã mời tham gia không hợp lệ.');
  }

  const invite = await fetchWorkspaceInvite(cleanToken);
  if (!invite || !invite.is_active || invite.workspace_mode === 'PERSONAL') {
    throw new Error(
      invite?.workspace_mode === 'PERSONAL'
        ? 'Quỹ cá nhân không hỗ trợ tham gia qua mã QR.'
        : 'Liên kết mời tham gia đã hết hạn hoặc bị tạm khóa bởi quản trị quỹ.',
    );
  }

  const cleanName = params.displayName.trim().slice(0, 120);
  if (!cleanName) {
    throw new Error('Vui lòng nhập tên hiển thị của bạn trong quỹ.');
  }

  // Inherit global payout bank info from /users/{uid} if available
  let bankBin = (params.userProfile?.payment_bank_bin || '').trim().slice(0, 16);
  let accountNo = (params.userProfile?.payment_account_no || '').trim().slice(0, 32);
  let accountName = (params.userProfile?.payment_account_name || '').trim().toUpperCase().slice(0, 120);
  if (!accountNo) {
    try {
      const userSnap = await getDoc(doc(db, 'users', uid));
      if (userSnap.exists()) {
        const prof = userSnap.data() as UserProfile;
        bankBin = (prof.payment_bank_bin || '').trim().slice(0, 16);
        accountNo = (prof.payment_account_no || '').trim().slice(0, 32);
        accountName = (prof.payment_account_name || '').trim().toUpperCase().slice(0, 120);
      }
    } catch {
      // Non-fatal
    }
  }

  const now = nowIso();
  const memberId = `mem_join_${uid}`;
  const cleanEmail = (params.email || auth.currentUser?.email || '').trim().toLowerCase().slice(0, 200);
  const rawAvatar = (params.avatarUrl || auth.currentUser?.photoURL || '').trim();
  const safeAvatar = /^https:\/\/.+/i.test(rawAvatar) ? rawAvatar.slice(0, 500) : '';

  const newMember: WorkspaceMember = {
    id: memberId,
    workspace_id: invite.workspace_id,
    user_id: uid,
    display_name: cleanName,
    member_kind: 'REAL',
    base_role: invite.default_role,
    default_weight: 1,
    sponsored_by_member_id: '',
    sub_group_id: '',
    claim_token: '',
    claimed_with_token: cleanToken,
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: bankBin,
    payment_account_no: accountNo,
    payment_account_name: accountName,
    ...(cleanEmail ? { email: cleanEmail } : {}),
    ...(safeAvatar ? { avatar_url: safeAvatar } : {}),
    created_at: now,
  };

  const path = `workspaces/${invite.workspace_id}/members/${memberId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'workspaces', invite.workspace_id, 'members', memberId), newMember);
    batch.update(doc(db, 'workspaces', invite.workspace_id), {
      member_uids: arrayUnion(uid),
      [`member_roles.${uid}`]: invite.default_role,
      last_claimed_member_id: memberId,
      updated_at: now,
    });
    await batch.commit();

    if (invite.default_role !== 'VIEWER') {
      try {
        await appendAuditLog({
          workspaceId: invite.workspace_id,
          actorMemberId: memberId,
          actorName: cleanName,
          action: 'QUICK_JOIN_QR',
          entityType: 'MEMBER',
          entityId: memberId,
          newSummary: `${cleanName} tham gia nhanh qua mã QR (${invite.default_role})`,
        });
      } catch {
        // Non-fatal audit log
      }
    }

    return {
      workspaceId: invite.workspace_id,
      memberId,
      role: invite.default_role,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// ==========================================
// EXPORT BUNDLE SHA-256 REGISTRY & VERIFICATION
// ==========================================

export async function registerExportBundle(params: {
  workspace: Workspace;
  cycle: Cycle;
  bundleType: ExportBundle['bundle_type'];
  filename: string;
  sha256Hash: string;
  txCount: number;
  totalVolume: number;
  actor: WorkspaceMember;
}): Promise<ExportBundle> {
  const id = generateId('exp');
  const now = nowIso();
  const rec: ExportBundle = {
    id,
    workspace_id: params.workspace.id,
    cycle_id: params.cycle.id,
    bundle_type: params.bundleType,
    filename: params.filename.slice(0, 200),
    sha256_hash: params.sha256Hash,
    tx_count: params.txCount,
    total_volume: params.totalVolume,
    created_by_name: params.actor.display_name,
    created_at: now,
  };
  const pubRec: PublicBundleHash = {
    sha256_hash: params.sha256Hash,
    workspace_id: params.workspace.id,
    workspace_name: params.workspace.name,
    cycle_name: params.cycle.name,
    filename: rec.filename,
    tx_count: params.txCount,
    total_volume: params.totalVolume,
    created_at: now,
  };
  const batch = writeBatch(db);
  batch.set(doc(db, 'workspaces', params.workspace.id, 'export_bundles', id), rec);
  batch.set(doc(db, 'public_bundle_hashes', params.sha256Hash), pubRec);
  await batch.commit();
  return rec;
}

export async function verifyPublicBundleHash(sha256: string): Promise<PublicBundleHash | null> {
  const clean = sha256.trim().toLowerCase();
  if (!/^[a-f0-9]{16,128}$/.test(clean)) return null;
  const snap = await getDoc(doc(db, 'public_bundle_hashes', clean));
  return snap.exists() ? (snap.data() as PublicBundleHash) : null;
}

// ==========================================
// LIVE DATABASE-LAYER IMMUTABILITY VERIFICATION
// ==========================================

export interface ImmutabilityProbeResult {
  auditUpdateBlocked: boolean;
  auditDeleteBlocked: boolean;
  approvedTxAmountEditBlocked: boolean;
  approvedTxDeleteBlocked: boolean;
  details: string[];
}

/**
 * Executes real adversarial mutation attempts against Firestore Security Rules
 * on an existing audit_logs entry and an APPROVED transaction to verify that
 * the database engine strictly rejects tampering with PERMISSION_DENIED.
 */
export async function runLiveDatabaseImmutabilityProbe(
  workspaceId: string,
  auditLogId?: string,
  approvedTxId?: string,
): Promise<ImmutabilityProbeResult> {
  const details: string[] = [];
  let auditUpdateBlocked = false;
  let auditDeleteBlocked = false;
  let approvedTxAmountEditBlocked = false;
  let approvedTxDeleteBlocked = false;

  if (auditLogId) {
    try {
      await updateDoc(doc(db, 'workspaces', workspaceId, 'audit_logs', auditLogId), {
        action: 'TAMPERED_ACTION',
      });
      details.push('CẢNH BÁO: UPDATE audit_logs không bị chặn!');
    } catch (e) {
      auditUpdateBlocked = true;
      details.push(`PASS · UPDATE audit_logs bị chặn tại tầng DB: ${(e as Error).message}`);
    }

    try {
      await deleteDoc(doc(db, 'workspaces', workspaceId, 'audit_logs', auditLogId));
      details.push('CẢNH BÁO: DELETE audit_logs không bị chặn!');
    } catch (e) {
      auditDeleteBlocked = true;
      details.push(`PASS · DELETE audit_logs bị chặn tại tầng DB: ${(e as Error).message}`);
    }
  } else {
    details.push('Chưa có bản ghi audit_logs để kiểm thử.');
  }

  if (approvedTxId) {
    try {
      await updateDoc(doc(db, 'workspaces', workspaceId, 'transactions', approvedTxId), {
        base_amount: 1,
      });
      details.push('CẢNH BÁO: UPDATE số tiền giao dịch APPROVED không bị chặn!');
    } catch (e) {
      approvedTxAmountEditBlocked = true;
      details.push(`PASS · UPDATE base_amount của giao dịch APPROVED bị chặn tại tầng DB: ${(e as Error).message}`);
    }

    try {
      await deleteDoc(doc(db, 'workspaces', workspaceId, 'transactions', approvedTxId));
      details.push('CẢNH BÁO: DELETE giao dịch APPROVED không bị chặn!');
    } catch (e) {
      approvedTxDeleteBlocked = true;
      details.push(`PASS · DELETE giao dịch APPROVED bị chặn tại tầng DB: ${(e as Error).message}`);
    }
  } else {
    details.push('Chưa có giao dịch APPROVED để kiểm thử.');
  }

  return {
    auditUpdateBlocked,
    auditDeleteBlocked,
    approvedTxAmountEditBlocked,
    approvedTxDeleteBlocked,
    details,
  };
}

export async function fetchWorkspaceSubCollectionOnce<T>(workspaceId: string, subName: string): Promise<T[]> {
  const q = query(collection(db, 'workspaces', workspaceId, subName), where('workspace_id', '==', workspaceId));
  const snap = await getDocs(q);
  return snap.docs.map((d) => d.data() as T);
}

export interface WorkspaceDirectorySummary {
  workspace_id: string;
  pool_balance: number;
  total_inflow: number;
  total_outflow: number;
  active_cycle_name: string;
  active_cycle_status?: Cycle['status'];
  active_members_count: number;
  pending_count: number;
  unpaid_count: number;
  tx_count: number;
  computed_at: string;
}

export function computeWorkspaceDirectorySummary(
  workspace: Workspace,
  data: Pick<WorkspaceHydratedData, 'cycles' | 'members' | 'transactions' | 'contributionRequests'>,
): WorkspaceDirectorySummary {
  const sortedCycles = [...(data.cycles || [])].sort((a, b) =>
    (b.start_date || '').localeCompare(a.start_date || ''),
  );
  const activeCycle = sortedCycles.find((c) => c.status === 'OPEN') || sortedCycles[0];
  const members = data.members || [];
  const transactions = data.transactions || [];
  const requests = data.contributionRequests || [];

  const metrics = computeCycleMetrics(activeCycle, members, transactions);
  const activeMembersCount = members.filter((m) => m.status === 'ACTIVE').length;

  let unpaidCount = 0;
  if (workspace.mode !== 'PERSONAL') {
    const unpaidMemberIds = new Set<string>();
    for (const r of requests) {
      if (activeCycle && r.cycle_id && r.cycle_id !== activeCycle.id) continue;
      if (r.status === 'UNPAID' || r.status === 'PARTIAL') {
        unpaidMemberIds.add(r.member_id);
      }
    }
    for (const pos of metrics.member_positions) {
      if (pos.net_position < 0) {
        unpaidMemberIds.add(pos.member_id);
      }
    }
    unpaidCount = unpaidMemberIds.size;
  }

  const cycleTxCount = activeCycle
    ? transactions.filter((tx) => tx.cycle_id === activeCycle.id).length
    : transactions.length;

  return {
    workspace_id: workspace.id,
    pool_balance: metrics.pool_balance,
    total_inflow: metrics.total_contributions,
    total_outflow: metrics.total_expenses,
    active_cycle_name: activeCycle?.name || '',
    active_cycle_status: activeCycle?.status,
    active_members_count: activeMembersCount || workspace.member_uids.length,
    pending_count: metrics.pending_txs.length,
    unpaid_count: unpaidCount,
    tx_count: cycleTxCount,
    computed_at: new Date().toISOString(),
  };
}

export async function fetchWorkspaceDirectorySummary(
  workspace: Workspace,
): Promise<WorkspaceDirectorySummary> {
  const [cycles, members, transactions, contributionRequests] = await Promise.all([
    fetchWorkspaceSubCollectionOnce<Cycle>(workspace.id, 'cycles'),
    fetchWorkspaceSubCollectionOnce<WorkspaceMember>(workspace.id, 'members'),
    fetchWorkspaceSubCollectionOnce<LedgerTransaction>(workspace.id, 'transactions'),
    workspace.mode !== 'PERSONAL'
      ? fetchWorkspaceSubCollectionOnce<ContributionRequest>(workspace.id, 'contribution_requests')
      : Promise.resolve([] as ContributionRequest[]),
  ]);
  return computeWorkspaceDirectorySummary(workspace, {
    cycles,
    members,
    transactions,
    contributionRequests,
  });
}

export async function fetchFullWorkspaceSnapshot(workspaceId: string): Promise<WorkspaceHydratedData> {
  const [
    subGroups,
    members,
    funds,
    fundPermissions,
    accounts,
    cycles,
    transactions,
    recurringRules,
    contributionRequests,
    unmatchedIncoming,
    settlementItems,
    overdueDebts,
    syncQuarantine,
    auditLogs,
    exportBundles,
  ] = await Promise.all([
    fetchWorkspaceSubCollectionOnce<SubGroup>(workspaceId, 'sub_groups'),
    fetchWorkspaceSubCollectionOnce<WorkspaceMember>(workspaceId, 'members'),
    fetchWorkspaceSubCollectionOnce<Fund>(workspaceId, 'funds'),
    fetchWorkspaceSubCollectionOnce<FundPermission>(workspaceId, 'fund_permissions'),
    fetchWorkspaceSubCollectionOnce<PaymentAccount>(workspaceId, 'payment_accounts'),
    fetchWorkspaceSubCollectionOnce<Cycle>(workspaceId, 'cycles'),
    fetchWorkspaceSubCollectionOnce<LedgerTransaction>(workspaceId, 'transactions'),
    fetchWorkspaceSubCollectionOnce<RecurringRule>(workspaceId, 'recurring_rules'),
    fetchWorkspaceSubCollectionOnce<ContributionRequest>(workspaceId, 'contribution_requests'),
    fetchWorkspaceSubCollectionOnce<UnmatchedIncoming>(workspaceId, 'unmatched_incoming'),
    fetchWorkspaceSubCollectionOnce<SettlementItem>(workspaceId, 'settlement_items'),
    fetchWorkspaceSubCollectionOnce<OverdueDebt>(workspaceId, 'overdue_debts'),
    fetchWorkspaceSubCollectionOnce<SyncQuarantine>(workspaceId, 'sync_quarantine'),
    fetchWorkspaceSubCollectionOnce<AuditLog>(workspaceId, 'audit_logs'),
    fetchWorkspaceSubCollectionOnce<ExportBundle>(workspaceId, 'export_bundles'),
  ]);

  let secretMap: Record<string, string> = {};
  try {
    const secrets = await fetchWorkspaceSubCollectionOnce<{ id: string; claim_token: string }>(
      workspaceId,
      'member_secrets',
    );
    for (const s of secrets) {
      if (s.id && s.claim_token) secretMap[s.id] = s.claim_token;
    }
  } catch {
    // Non-admin callers are denied member_secrets — keep claim_token empty
  }

  const hydratedMembers = members
    .map((m) => (secretMap[m.id] ? { ...m, claim_token: secretMap[m.id] } : m))
    .sort((a, b) => a.display_name.localeCompare(b.display_name));

  return {
    subGroups: [...subGroups].sort((a, b) => a.name.localeCompare(b.name)),
    members: hydratedMembers,
    funds: [...funds].sort((a, b) => a.name.localeCompare(b.name)),
    fundPermissions: [...fundPermissions].sort((a, b) => a.created_at.localeCompare(b.created_at)),
    accounts: [...accounts].sort((a, b) => a.name.localeCompare(b.name)),
    cycles: [...cycles].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    transactions: [...transactions].sort((a, b) => a.server_seq - b.server_seq),
    recurringRules: [...recurringRules].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    contributionRequests: [...contributionRequests].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    unmatchedIncoming: [...unmatchedIncoming].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    settlementItems: [...settlementItems].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    overdueDebts: [...overdueDebts].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    syncQuarantine: [...syncQuarantine].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    auditLogs: [...auditLogs].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    exportBundles: [...exportBundles].sort((a, b) => b.created_at.localeCompare(a.created_at)),
  };
}

export async function fetchAllWorkspacesFullSnapshot(
  workspaces: Workspace[],
  onProgress?: (done: number, total: number, currentName: string) => void,
): Promise<Array<{ workspace: Workspace; data: WorkspaceHydratedData }>> {
  const results: Array<{ workspace: Workspace; data: WorkspaceHydratedData }> = [];
  const total = workspaces.length;
  const CONCURRENCY = 3;
  let completed = 0;

  for (let i = 0; i < total; i += CONCURRENCY) {
    const batch = workspaces.slice(i, i + CONCURRENCY);
    const batchSnapshots = await Promise.all(
      batch.map(async (ws) => {
        const data = await fetchFullWorkspaceSnapshot(ws.id);
        completed++;
        onProgress?.(completed, total, ws.name);
        return { workspace: ws, data };
      }),
    );
    results.push(...batchSnapshots);
  }

  return results;
}




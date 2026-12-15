import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
  where,
  writeBatch,
} from "../../lib/dataStore.ts";
import { db, handleFirestoreError, OperationType } from "../../lib/firebase.ts";
import {
  AuditLog,
  ContributionRequest,
  Cycle,
  CycleSummarySnapshot,
  ExportBundle,
  Fund,
  FundPermission,
  LedgerTransaction,
  OverdueDebt,
  PaymentAccount,
  RecurringRule,
  SettlementItem,
  SubGroup,
  SyncQuarantine,
  UnmatchedIncoming,
  WorkspaceMember,
} from "../../types/ledger.ts";
import {
  computeCycleFundAndAccountDeltas,
  computeCycleMetrics,
} from "../../core/ledgerMath.ts";
import { partitionCountableTransactions } from "../../core/splitIntegrity.ts";
import { diffCycleSummary, type SummaryDiff } from "../../core/summaryReconcile.ts";
import { reportClientError } from "../../core/errorTelemetry.ts";
import {
  getActiveUid,
  isFirestoreIndexPrecondition,
  isFirestorePermissionDenied,
  nowIso,
  OptionalWorkspaceCollectionKey,
  WorkspaceHydratedData,
  WorkspaceSubscriptionOptions,
} from "./shared.ts";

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
          if (key === 'cycles') {
            flushBatch();
            return;
          }
        }
        scheduleFlush(coreReadyFired ? 16 : 30);
      },
      (error) => {
        if (disposed || !getActiveUid()) return;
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
  let activeUnsub: (() => void) | null = null;
  const path = `workspaces/${workspaceId}/${cfg.subName}`;

  const attach = (useOptimizedQuery: boolean) => {
    if (disposed) return;
    if (activeUnsub) {
      try {
        activeUnsub();
      } catch {
        // Ignore teardown errors
      }
      activeUnsub = null;
    }

    const colRef = collection(db, 'workspaces', workspaceId, cfg.subName);
    let q = query(colRef, where('workspace_id', '==', workspaceId));
    if (useOptimizedQuery) {
      if (key === 'syncQuarantine') {
        q = query(colRef, where('workspace_id', '==', workspaceId), where('status', '==', 'QUARANTINED'));
      } else if (key === 'unmatchedIncoming') {
        q = query(colRef, where('workspace_id', '==', workspaceId), orderBy('created_at', 'desc'), limit(200));
      } else if (key === 'contributionRequests' || key === 'settlementItems') {
        q = query(colRef, where('workspace_id', '==', workspaceId), orderBy('created_at', 'desc'), limit(500));
      }
    }

    const unsub = onSnapshot(
      q,
      (snap) => {
        if (disposed) return;
        let items = snap.docs.map((d) => d.data());
        if (!useOptimizedQuery && key === 'syncQuarantine') {
          items = items.filter((d) => (d as SyncQuarantine).status === 'QUARANTINED');
        }
        items.sort(cfg.sortFn);
        onUpdate({ [key]: items } as Partial<WorkspaceHydratedData>);
      },
      (error) => {
        if (disposed || !getActiveUid()) return;
        if (useOptimizedQuery && isFirestoreIndexPrecondition(error)) {
          attach(false);
          return;
        }
        if (isFirestorePermissionDenied(error) && onPermissionDenied) {
          disposed = true;
          if (activeUnsub) activeUnsub();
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

export const MAX_CACHED_CYCLES = 25;

const cycleTxMemoryCache = new Map<string, LedgerTransaction[]>();
const cycleTxClosedImmutableCache = new Map<string, LedgerTransaction[]>();

function setBoundedCacheEntry(
  cache: Map<string, LedgerTransaction[]>,
  key: string,
  value: LedgerTransaction[],
): void {
  if (cache.has(key)) {
    cache.delete(key);
  }
  cache.set(key, value);
  while (cache.size > MAX_CACHED_CYCLES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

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

export function subscribeCycleTransactions(
  workspaceId: string,
  cycleId: string,
  onUpdate: (transactions: LedgerTransaction[]) => void,
  onError: (err: Error) => void,
  options?: { onPermissionDenied?: () => void; isClosed?: boolean },
): () => void {
  let disposed = false;
  let activeUnsub: (() => void) | null = null;
  const cacheKey = `${workspaceId}:${cycleId}`;
  const path = `workspaces/${workspaceId}/transactions`;

  const cached = getCachedCycleTransactions(workspaceId, cycleId);
  if (cached) {
    onUpdate(cached);
    if (options?.isClosed) {
      return () => {
        disposed = true;
      };
    }
  }

  // CLOSED cycles are immutable; serve via single one-shot fetch instead of holding a live listener
  if (options?.isClosed) {
    void fetchCycleTransactionsOnce(workspaceId, cycleId, true)
      .then((items) => {
        if (!disposed) onUpdate(items);
      })
      .catch((err) => {
        if (disposed || !getActiveUid()) return;
        if (isFirestorePermissionDenied(err) && options.onPermissionDenied) {
          options.onPermissionDenied();
          return;
        }
        onError(err instanceof Error ? err : new Error(String(err)));
      });
    return () => {
      disposed = true;
    };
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
        setBoundedCacheEntry(cycleTxMemoryCache, cacheKey, items);
        onUpdate(items);
      },
      (error) => {
        if (disposed || !getActiveUid()) return;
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
      if (disposed || !getActiveUid()) return;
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
    setBoundedCacheEntry(cycleTxMemoryCache, key, items);
    if (isClosed) setBoundedCacheEntry(cycleTxClosedImmutableCache, key, items);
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
      setBoundedCacheEntry(cycleTxMemoryCache, key, items);
      if (isClosed) setBoundedCacheEntry(cycleTxClosedImmutableCache, key, items);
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
  const { countable: countableCycleTxs } = partitionCountableTransactions(cycleTxs);
  const metrics = computeCycleMetrics(cycle, members, transactions);
  const { fundDeltas, accountDeltas } = computeCycleFundAndAccountDeltas(cycleTxs, transactions);
  return {
    total_contributions: Math.max(0, Math.round(metrics.total_contributions)),
    total_expenses: Math.max(0, Math.round(metrics.total_expenses)),
    pool_balance: Math.round(metrics.pool_balance),
    approved_tx_count: countableCycleTxs.filter((tx) => tx.status === 'APPROVED').length,
    pending_tx_count: countableCycleTxs.filter((tx) => tx.status === 'PENDING').length,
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
  } catch (err) {
    // Chỉ là tối ưu: bỏ qua khi không có quyền hoặc đã có bản tóm tắt, nhưng ghi lại các lỗi khác để còn biết.
    if (!isFirestorePermissionDenied(err)) {
      reportClientError('Firestore', err, { operationType: 'BACKFILL_CLOSED_SUMMARY' });
    }
  }
}

export interface ClosedSummaryMismatch {
  cycle: Cycle;
  diffs: SummaryDiff[];
}

/**
 * Tính lại bản tóm tắt của từng kỳ đã đóng từ giao dịch trên máy chủ và báo kỳ nào lệch.
 * Bản tóm tắt chỉ được ghi một lần, nên ở đây chỉ báo chứ không sửa.
 */
export async function reconcileClosedCycleSummaries(params: {
  workspaceId: string;
  cycles: Cycle[];
  members: WorkspaceMember[];
}): Promise<{ checked: number; mismatches: ClosedSummaryMismatch[] }> {
  const closed = params.cycles.filter((c) => c.status === 'CLOSED' && c.closed_summary);
  const mismatches: ClosedSummaryMismatch[] = [];
  for (const cycle of closed) {
    const txs = await fetchCycleTransactionsOnce(params.workspaceId, cycle.id, true);
    const actual = buildCycleSummarySnapshot(cycle, params.members, txs);
    const diffs = diffCycleSummary(cycle.closed_summary!, actual);
    if (diffs.length > 0) mismatches.push({ cycle, diffs });
  }
  return { checked: closed.length, mismatches };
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
      if (disposed || !getActiveUid()) return;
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
    let slotUnsub: (() => void) | null = null;

    const attach = (useOrdered: boolean) => {
      if (disposed) return;
      if (slotUnsub) {
        const idx = unsubs.indexOf(slotUnsub);
        if (idx >= 0) unsubs.splice(idx, 1);
        try {
          slotUnsub();
        } catch {
          // Ignore teardown errors
        }
        slotUnsub = null;
      }

      const colRef = collection(db, 'workspaces', workspaceId, subName);
      const q = useOrdered
        ? query(colRef, where('workspace_id', '==', workspaceId), orderBy('created_at', 'desc'), limit(maxDocs))
        : query(colRef, where('workspace_id', '==', workspaceId));

      const unsub = onSnapshot(
        q,
        (snap) => {
          if (disposed) return;
          const items = snap.docs
            .map((d) => d.data() as T)
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .slice(0, maxDocs);
          onUpdate({ [key]: items } as Partial<WorkspaceHydratedData>);
        },
        (error) => {
          if (disposed || !getActiveUid()) return;
          if (useOrdered && isFirestoreIndexPrecondition(error)) {
            attach(false);
            return;
          }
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
        slotUnsub = unsub;
        unsubs.push(unsub);
      }
    };

    attach(true);
  };

  subLimited<AuditLog>('audit_logs', 'auditLogs', 100);
  subLimited<ExportBundle>('export_bundles', 'exportBundles', 50);

  return disposeAll;
}

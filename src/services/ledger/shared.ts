import {
  collection,
  doc,
  DocumentReference,
  getDocs,
  limit,
  query,
  setDoc,
  where,
  writeBatch,
} from '../../lib/dataStore.ts';
import { auth, db, handleFirestoreError, OperationType } from '../../lib/firebase.ts';
import { isLocalStorageMode, LOCAL_USER_UID } from '../../lib/localMode.ts';
import {
  AuditLog,
  ContributionRequest,
  Cycle,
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
} from '../../types/ledger.ts';
import { generateId } from '../../core/ledgerMath.ts';

export function nowIso(): string {
  return new Date().toISOString();
}

export function getActiveUid(): string | null {
  return isLocalStorageMode() ? LOCAL_USER_UID : (auth.currentUser?.uid ?? null);
}

export function requireUid(): string {
  const uid = getActiveUid();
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

export function isFirestorePermissionDenied(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code || '';
  const msg = error instanceof Error ? error.message : String(error || '');
  return (
    code === 'permission-denied' ||
    /permission[-_ ]denied|missing or insufficient permissions/i.test(msg)
  );
}

export function isFirestoreIndexPrecondition(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code || '';
  const msg = error instanceof Error ? error.message : String(error || '');
  return code === 'failed-precondition' || /requires an index|failed[-_ ]precondition/i.test(msg);
}

/**
 * Checks whether at least one document in a workspace subcollection has `field == value`
 * using a 1-read indexed query, gracefully falling back to a workspace scan if the composite
 * index has not been deployed yet.
 */
export async function hasMatchingSubDoc(
  workspaceId: string,
  subName: string,
  field: string,
  value: string,
): Promise<boolean> {
  if (!value) return false;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'workspaces', workspaceId, subName),
        where('workspace_id', '==', workspaceId),
        where(field, '==', value),
        limit(1),
      ),
    );
    return !snap.empty;
  } catch (err) {
    if (isFirestoreIndexPrecondition(err)) {
      const fallbackSnap = await getDocs(
        query(collection(db, 'workspaces', workspaceId, subName), where('workspace_id', '==', workspaceId)),
      );
      return fallbackSnap.docs.some((d) => (d.data() as Record<string, unknown>)[field] === value);
    }
    throw err;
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

export interface AuditLogInput {
  workspaceId: string;
  actorMemberId: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  oldSummary?: string;
  newSummary?: string;
}

/** Mã nhật ký cố định theo sự kiện, để ghi cùng lần với giao dịch và thử lại không sinh bản trùng. */
export function auditLogIdFor(entityId: string, event: string): string {
  return `aud_${entityId}_${event}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

export function buildAuditLog(params: AuditLogInput, id: string = generateId('aud')): AuditLog {
  return {
    id,
    workspace_id: params.workspaceId,
    actor_uid: requireUid(),
    actor_member_id: params.actorMemberId || 'SYSTEM',
    actor_name: params.actorName.slice(0, 120),
    action: params.action.slice(0, 80),
    entity_type: params.entityType.slice(0, 64),
    entity_id: params.entityId.slice(0, 128),
    old_summary: (params.oldSummary ?? '').slice(0, 1000),
    new_summary: (params.newSummary ?? '').slice(0, 1000),
    created_at: nowIso(),
  };
}

export function auditLogRef(workspaceId: string, id: string) {
  return doc(db, 'workspaces', workspaceId, 'audit_logs', id);
}

export async function appendAuditLog(params: AuditLogInput): Promise<AuditLog> {
  const log = buildAuditLog(params);
  const path = `workspaces/${params.workspaceId}/audit_logs/${log.id}`;
  try {
    await setDoc(auditLogRef(params.workspaceId, log.id), log);
    return log;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function fetchWorkspaceSubCollectionOnce<T>(
  workspaceId: string,
  subName: string,
): Promise<T[]> {
  const q = query(
    collection(db, 'workspaces', workspaceId, subName),
    where('workspace_id', '==', workspaceId),
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => d.data() as T);
}

export type BatchOp =
  | { type: 'set'; ref: DocumentReference; data: Record<string, unknown> }
  | { type: 'update'; ref: DocumentReference; data: Record<string, unknown> }
  | { type: 'delete'; ref: DocumentReference };

/**
 * Commits an arbitrary number of Firestore write operations safely under the 500-op batch cap.
 */
export async function commitBatchOperations(ops: BatchOp[], chunkSize = 400): Promise<void> {
  if (ops.length === 0) return;
  const safeChunk = Math.max(1, Math.min(450, Math.floor(chunkSize)));
  for (let i = 0; i < ops.length; i += safeChunk) {
    const slice = ops.slice(i, i + safeChunk);
    const batch = writeBatch(db);
    for (const op of slice) {
      if (op.type === 'set') {
        batch.set(op.ref, op.data);
      } else if (op.type === 'update') {
        batch.update(op.ref, op.data);
      } else {
        batch.delete(op.ref);
      }
    }
    await batch.commit();
  }
}

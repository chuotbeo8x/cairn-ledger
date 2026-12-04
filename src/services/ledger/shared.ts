import { collection, doc, getDocs, query, setDoc, where } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../../lib/firebase.ts';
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

export function requireUid(): string {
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

export function isFirestorePermissionDenied(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code || '';
  const msg = error instanceof Error ? error.message : String(error || '');
  return (
    code === 'permission-denied' ||
    /permission[-_ ]denied|missing or insufficient permissions/i.test(msg)
  );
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

import { collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, where, writeBatch } from "../../lib/dataStore.ts";
import { deleteWorkspaceSnapshotCache } from "../../core/offlineDb.ts";
import { auth, db } from "../../lib/firebase.ts";
import { isLocalStorageMode, LOCAL_USER_UID } from "../../lib/localMode.ts";
import { getActiveUid } from "../ledger/shared.ts";
import {
  AuditLog,
  ContributionRequest,
  Cycle,
  Fund,
  FundPermission,
  LedgerTransaction,
  OverdueDebt,
  PaymentAccount,
  RecurringRule,
  SettlementItem,
  SubGroup,
  SYSTEM_KINDS,
  SYSTEM_POOL_ID,
  SystemKind,
  TransactionSplit,
  TxType,
  UnmatchedIncoming,
  Workspace,
  WorkspaceMember,
} from "../../types/ledger.ts";
import {
  generateId,
  generateToken,
  getMemberSubGroupIds,
  getLocalTodayIso,
  inferLegacySystemKind,
  normalizeSubGroupIds,
} from "../../core/ledgerMath.ts";
import { ImportFundResult, ImportProgress, nowIso, parseIso } from "./shared.ts";
import { DEFAULT_CYCLE_PRIVACY_MASKED } from '../../core/publicPrivacy.ts';

const RESTORABLE_TX_TYPES: readonly TxType[] = ['CONTRIBUTION', 'EXPENSE', 'ADVANCE', 'SETTLE_ADVANCE', 'REFUND', 'TRANSFER'];

function normalizeRestoredTxType(raw: unknown): TxType {
  return RESTORABLE_TX_TYPES.includes(raw as TxType) ? (raw as TxType) : 'EXPENSE';
}

export interface NativeBackupWorkspaceEntry {
  id: string;
  name: string;
  mode: Workspace['mode'];
  currency: string;
  archived: boolean;
  cycleCount: number;
  memberCount: number;
  transactionCount: number;
  totalExpenseAmount: number;
  exportedAt: string;
  rawWorkspace: Workspace;
  rawData: Record<string, unknown>;
}

export interface NativeBackupInspection {
  schema: 'fundhub.system.backup.v1' | 'fundhub.workspace.backup.v1';
  exportedAt: string;
  totalWorkspaces: number;
  workspaces: NativeBackupWorkspaceEntry[];
}

export function isFundHubNativeBackup(rawData: unknown): boolean {
  if (!rawData || typeof rawData !== 'object') return false;
  const schema = (rawData as Record<string, unknown>).schema;
  return schema === 'fundhub.system.backup.v1' || schema === 'fundhub.workspace.backup.v1';
}

export function parseFundHubBackup(rawData: unknown): NativeBackupInspection {
  if (!rawData || typeof rawData !== 'object') {
    throw new Error('Tệp sao lưu JSON không hợp lệ.');
  }
  const root = rawData as Record<string, unknown>;
  const schema = root.schema;
  const exportedAt = typeof root.exported_at === 'string' ? root.exported_at : nowIso();

  const rawEntries: Array<{ workspace: Workspace; data: Record<string, unknown> }> = [];
  if (schema === 'fundhub.system.backup.v1' && Array.isArray(root.workspaces)) {
    for (const item of root.workspaces) {
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        if (obj.workspace && typeof obj.workspace === 'object') {
          rawEntries.push({
            workspace: obj.workspace as Workspace,
            data: (obj.data && typeof obj.data === 'object' ? obj.data : {}) as Record<string, unknown>,
          });
        }
      }
    }
  } else if (schema === 'fundhub.workspace.backup.v1' && root.workspace && typeof root.workspace === 'object') {
    rawEntries.push({
      workspace: root.workspace as Workspace,
      data: (root.data && typeof root.data === 'object' ? root.data : {}) as Record<string, unknown>,
    });
  } else {
    throw new Error('Không nhận diện được định dạng sao lưu FundHub.');
  }

  const workspaces: NativeBackupWorkspaceEntry[] = rawEntries.map(({ workspace, data }) => {
    const cycles = Array.isArray(data.cycles) ? data.cycles : [];
    const members = Array.isArray(data.members) ? data.members : [];
    const txs = Array.isArray(data.transactions) ? (data.transactions as LedgerTransaction[]) : [];
    const totalExpenseAmount = txs
      .filter((tx) => tx.tx_type === 'EXPENSE' && tx.status === 'APPROVED')
      .reduce((sum, tx) => sum + (Number(tx.base_amount) || 0), 0);

    return {
      id: workspace.id || generateId('ws'),
      name: String(workspace.name || 'Quỹ FundHub'),
      mode: workspace.mode || 'GROUP',
      currency: String(workspace.base_currency || 'VND'),
      archived: Boolean(workspace.archived),
      cycleCount: cycles.length,
      memberCount: members.length,
      transactionCount: txs.length,
      totalExpenseAmount,
      exportedAt,
      rawWorkspace: workspace,
      rawData: data,
    };
  });

  return {
    schema,
    exportedAt,
    totalWorkspaces: workspaces.length,
    workspaces,
  };
}

export interface ImportNativeWorkspaceOptions {
  entry: NativeBackupWorkspaceEntry;
  ownerUid?: string;
  ownerEmail?: string;
  ownerDisplayName?: string;
  targetWorkspaceName?: string;
  preserveArchived?: boolean;
  resumeWorkspaceId?: string;
  onProgress?: (progress: ImportProgress) => void;
}

export class ResumeableRestoreError extends Error {
  workspaceId: string;
  workspaceName: string;
  causeError: unknown;

  constructor(causeError: unknown, workspaceId: string, workspaceName: string) {
    const msg =
      causeError instanceof Error
        ? causeError.message
        : String(causeError || 'Lỗi không xác định khi khôi phục.');
    super(msg);
    this.name = 'ResumeableRestoreError';
    this.workspaceId = workspaceId;
    this.workspaceName = workspaceName;
    this.causeError = causeError;
  }
}

const RESTORE_SUBCOLLECTIONS = [
  'sub_groups',
  'members',
  'member_secrets',
  'funds',
  'fund_permissions',
  'payment_accounts',
  'cycles',
  'transactions',
  'recurring_rules',
  'contribution_requests',
  'unmatched_incoming',
  'settlement_items',
  'overdue_debts',
  'audit_logs',
] as const;

function fnv1aPair(seed: string): string {
  let h1 = 0x811c9dc5 >>> 0;
  let h2 = 0x9e3779b9 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(36)}_${h2.toString(36)}`;
}

export function deterministicRestoreDocId(prefix: string, wsId: string, sourceKey: string): string {
  return `${prefix}_${fnv1aPair(`${wsId}:${prefix}:${sourceKey}`)}`.slice(0, 64);
}

/**
 * Deletes an incomplete restoring:true draft workspace and all partial subcollections cleanly.
 * Never deletes active workspaces (requires ws.restoring === true).
 */
export async function deleteIncompleteRestoringWorkspace(workspaceId: string): Promise<void> {
  if (!workspaceId) {
    throw new Error('Thiếu mã quỹ cần xóa.');
  }
  const currentUid = getActiveUid();
  if (!currentUid) {
    throw new Error('Vui lòng đăng nhập tài khoản trước khi xóa quỹ dở.');
  }

  const wsRef = doc(db, 'workspaces', workspaceId);
  const wsSnap = await getDoc(wsRef);
  if (!wsSnap.exists()) {
    await deleteWorkspaceSnapshotCache(workspaceId).catch(() => {});
    return;
  }
  const wsData = wsSnap.data() as Workspace;
  if (!wsData.restoring) {
    throw new Error('Không thể xóa quỹ đang hoạt động bằng thao tác dọn quỹ dở.');
  }
  if (wsData.owner_uid !== currentUid) {
    throw new Error('Chỉ chủ quỹ mới có quyền xóa quỹ đang khôi phục dở.');
  }

  for (const subcol of RESTORE_SUBCOLLECTIONS) {
    const snap = await getDocs(
      query(
        collection(db, 'workspaces', workspaceId, subcol),
        where('workspace_id', '==', workspaceId),
      ),
    );
    if (snap.empty) continue;
    const CHUNK = 400;
    for (let i = 0; i < snap.docs.length; i += CHUNK) {
      const slice = snap.docs.slice(i, i + CHUNK);
      const batch = writeBatch(db);
      for (const d of slice) {
        batch.delete(d.ref);
      }
      await batch.commit();
    }
  }

  await deleteDoc(wsRef);
  await deleteWorkspaceSnapshotCache(workspaceId).catch(() => {});
}

export async function importNativeWorkspaceBundle(
  options: ImportNativeWorkspaceOptions,
): Promise<ImportFundResult> {
  const currentUid = options.ownerUid || getActiveUid();
  if (!currentUid) {
    throw new Error('Vui lòng đăng nhập tài khoản trước khi khôi phục dữ liệu.');
  }

  const onProgress = options.onProgress || (() => {});
  const { rawWorkspace: srcWs, rawData } = options.entry;
  const now = nowIso();
  const cleanEmail = (
    options.ownerEmail || (isLocalStorageMode() ? '' : auth.currentUser?.email || '')
  )
    .trim()
    .toLowerCase();

  onProgress({
    phase: 'PREPARING',
    message: `Đang chuẩn bị khôi phục "${srcWs.name}"...`,
    percent: 8,
    itemsProcessed: 0,
    totalItems: 100,
  });

  const asArr = <T,>(val: unknown): T[] => (Array.isArray(val) ? (val as T[]) : []);
  const srcSubGroups = asArr<SubGroup>(rawData.sub_groups ?? rawData.subGroups);
  const srcMembers = asArr<WorkspaceMember>(rawData.members);
  const srcFunds = asArr<Fund>(rawData.funds);
  const srcFundPerms = asArr<FundPermission>(rawData.fund_permissions ?? rawData.fundPermissions);
  const srcAccounts = asArr<PaymentAccount>(rawData.payment_accounts ?? rawData.accounts);
  const srcCycles = asArr<Cycle>(rawData.cycles);
  const srcTxs = asArr<LedgerTransaction>(rawData.transactions);
  const srcRecurring = asArr<RecurringRule>(rawData.recurring_rules ?? rawData.recurringRules);
  const srcContribReqs = asArr<ContributionRequest>(
    rawData.contribution_requests ?? rawData.contributionRequests,
  );
  const srcUnmatched = asArr<UnmatchedIncoming>(rawData.unmatched_incoming ?? rawData.unmatchedIncoming);
  const srcSettlements = asArr<SettlementItem>(rawData.settlement_items ?? rawData.settlementItems);
  const srcOverdue = asArr<OverdueDebt>(rawData.overdue_debts ?? rawData.overdueDebts);
  const srcAuditLogs = asArr<AuditLog>(rawData.audit_logs ?? rawData.auditLogs);

  const resumeWorkspaceId =
    typeof options.resumeWorkspaceId === 'string' ? options.resumeWorkspaceId.trim() : '';
  const isResume = Boolean(resumeWorkspaceId);
  const newWsId = resumeWorkspaceId || generateId('ws');
  const wsName = (options.targetWorkspaceName || srcWs.name || 'Quỹ khôi phục').trim().slice(0, 120);
  const wsMode: Workspace['mode'] =
    srcWs.mode === 'PERSONAL' || srcWs.mode === 'GROUP' || srcWs.mode === 'ORGANIZATION'
      ? srcWs.mode
      : 'GROUP';
  const baseCurrency = String(srcWs.base_currency || 'VND').slice(0, 8);

  // Build deterministic ID remapping tables derived from (newWsId, sourceId, index)
  // so resumed restores never duplicate documents already committed before failure.
  const memberIdMap = new Map<string, string>();
  const subGroupIdMap = new Map<string, string>();
  const fundIdMap = new Map<string, string>();
  const accIdMap = new Map<string, string>();
  const cycleIdMap = new Map<string, string>();
  const txIdMap = new Map<string, string>();

  const buildDetIds = <T extends { id?: string }>(
    items: T[],
    prefix: string,
    map: Map<string, string>,
  ): string[] =>
    items.map((item, idx) => {
      const rawId = String(item.id || '').trim();
      const detId = deterministicRestoreDocId(prefix, newWsId, `${rawId || 'item'}:${idx}`);
      if (rawId && !map.has(rawId)) {
        map.set(rawId, detId);
      }
      return detId;
    });

  const detMemberIds = buildDetIds(srcMembers, 'mem', memberIdMap);
  const detSubGroupIds = buildDetIds(srcSubGroups, 'sg', subGroupIdMap);
  const detFundIds = buildDetIds(srcFunds, 'fnd', fundIdMap);
  const detAccIds = buildDetIds(srcAccounts, 'acc', accIdMap);
  const detCycleIds = buildDetIds(srcCycles, 'cyc', cycleIdMap);
  const sortedTxs = [...srcTxs].sort((a, b) => (a.server_seq || 0) - (b.server_seq || 0));
  const detTxIds = buildDetIds(sortedTxs, 'tx', txIdMap);

  const mapMember = (id?: string) => {
    if (!id) return '';
    if (id === SYSTEM_POOL_ID) return SYSTEM_POOL_ID;
    return memberIdMap.get(id) ?? '';
  };

  // Identify which member corresponds to the importing owner
  let ownerMemberOldId =
    srcMembers.find((m) => m.user_id === currentUid)?.id ||
    (cleanEmail
      ? srcMembers.find((m) => (m.email || '').trim().toLowerCase() === cleanEmail)?.id
      : undefined) ||
    srcMembers.find((m) => m.base_role === 'OWNER')?.id ||
    srcMembers[0]?.id ||
    '';

  const maxSeq = sortedTxs.reduce((mx, tx) => Math.max(mx, Math.floor(Number(tx.server_seq) || 0)), 0);
  const nextServerSeq = Math.max(1, Math.floor(Number(srcWs.next_server_seq) || 0), maxSeq + 1);

  // Phase 1: Create workspace initially single-user with restoring:true so it stays hidden
  // from active fund lists until every subcollection batch and final update completes.
  let existingWsCreatedAt = '';
  if (isResume) {
    const existingWsSnap = await getDoc(doc(db, 'workspaces', newWsId));
    if (!existingWsSnap.exists()) {
      throw new Error('Không tìm thấy quỹ đang khôi phục dở để ghi tiếp.');
    }
    const existingWs = existingWsSnap.data() as Workspace;
    if (existingWs.owner_uid !== currentUid) {
      throw new Error('Chỉ chủ quỹ mới có quyền tiếp tục khôi phục quỹ này.');
    }
    if (!existingWs.restoring) {
      throw new Error('Quỹ này đã hoàn tất khôi phục trước đó.');
    }
    existingWsCreatedAt = existingWs.created_at || '';
  }

  const initialWsDoc: Workspace = {
    id: newWsId,
    name: wsName,
    mode: wsMode,
    base_currency: baseCurrency,
    approval_required: wsMode === 'ORGANIZATION',
    default_settlement_mode:
      srcWs.default_settlement_mode === 'POOL_ONLY' ||
      srcWs.default_settlement_mode === 'P2P_ONLY' ||
      srcWs.default_settlement_mode === 'HYBRID'
        ? srcWs.default_settlement_mode
        : 'POOL_ONLY',
    default_rollover_mode:
      srcWs.default_rollover_mode === 'FULL_ROLLOVER' ||
      srcWs.default_rollover_mode === 'POOL_ONLY_ROLLOVER' ||
      srcWs.default_rollover_mode === 'PARTIAL_ROLLOVER'
        ? srcWs.default_rollover_mode
        : 'FULL_ROLLOVER',
    owner_uid: currentUid,
    member_uids: [currentUid],
    ...(cleanEmail ? { member_emails: [cleanEmail] } : {}),
    member_roles: { [currentUid]: 'OWNER' },
    next_server_seq: nextServerSeq,
    last_claimed_member_id: '',
    restoring: true,
    archived: false,
    created_at: existingWsCreatedAt || parseIso(srcWs.created_at, now),
    updated_at: now,
  };

  if (!isResume) {
    onProgress({
      phase: 'WORKSPACE',
      message: `Đang tạo không gian quỹ "${wsName}"...`,
      percent: 16,
      itemsProcessed: 1,
      totalItems: 100,
    });

    await setDoc(doc(db, 'workspaces', newWsId), initialWsDoc);
  } else {
    onProgress({
      phase: 'WORKSPACE',
      message: `Đang kiểm tra phần đã ghi của "${wsName}"...`,
      percent: 16,
      itemsProcessed: 1,
      totalItems: 100,
    });
  }

  try {
    const existingKeys = new Set<string>();
    const existingCycleStatuses = new Map<string, string>();
    const existingTxStatuses = new Map<string, string>();

    if (isResume) {
      for (const subcol of RESTORE_SUBCOLLECTIONS) {
        const snap = await getDocs(
          query(
            collection(db, 'workspaces', newWsId, subcol),
            where('workspace_id', '==', newWsId),
          ),
        );
        for (const d of snap.docs) {
          existingKeys.add(`${subcol}/${d.id}`);
          if (subcol === 'cycles') {
            const cData = d.data() as Partial<Cycle>;
            if (cData.status) existingCycleStatuses.set(d.id, cData.status);
          } else if (subcol === 'transactions') {
            const tData = d.data() as Partial<LedgerTransaction>;
            if (tData.status) existingTxStatuses.set(d.id, tData.status);
          }
        }
      }
    }

    // Helper to commit writes in chunks <= 400 (skipping docs already written before interruption)
    const queuedWrites: Array<{ path: [string, ...string[]]; data: Record<string, unknown> }> = [];
    const flushWrites = async (
      writes: Array<{ path: [string, ...string[]]; data: Record<string, unknown> }>,
      phase: ImportProgress['phase'],
      label: string,
      startPct: number,
      endPct: number,
    ) => {
      const pendingWrites = isResume
        ? writes.filter((w) => !existingKeys.has(`${w.path[2]}/${w.path[3]}`))
        : writes;
      const skipped = writes.length - pendingWrites.length;
      if (pendingWrites.length === 0) {
        onProgress({
          phase,
          message: `${label} (${writes.length}/${writes.length})...`,
          percent: endPct,
          itemsProcessed: writes.length,
          totalItems: Math.max(1, writes.length),
        });
        return;
      }
      const CHUNK = 400;
      for (let i = 0; i < pendingWrites.length; i += CHUNK) {
        const slice = pendingWrites.slice(i, i + CHUNK);
        const batch = writeBatch(db);
        for (const item of slice) {
          const [first, ...rest] = item.path;
          batch.set(doc(db, first, ...rest), item.data);
        }
        await batch.commit();
        const doneTotal = skipped + i + slice.length;
        const frac = Math.min(1, doneTotal / Math.max(1, writes.length));
        onProgress({
          phase,
          message: `${label} (${Math.min(writes.length, doneTotal)}/${writes.length})...`,
          percent: Math.round(startPct + (endPct - startPct) * frac),
          itemsProcessed: Math.min(writes.length, doneTotal),
          totalItems: Math.max(1, writes.length),
        });
      }
    };

    // Phase 2: Prepare members, sub_groups, funds, accounts, and OPEN cycles
    const finalMemberUids = new Set<string>([currentUid]);
    const finalMemberEmails = new Set<string>(cleanEmail ? [cleanEmail] : []);
    const finalMemberRoles: Record<string, WorkspaceMember['base_role']> = { [currentUid]: 'OWNER' };

    if (srcMembers.length === 0) {
      const fallbackOwnerId = deterministicRestoreDocId('mem', newWsId, '__fallback__');
      ownerMemberOldId = '__FALLBACK__';
      memberIdMap.set('__FALLBACK__', fallbackOwnerId);
    const ownerMem: WorkspaceMember = {
      id: fallbackOwnerId,
      workspace_id: newWsId,
      user_id: currentUid,
      display_name: (options.ownerDisplayName || 'Chủ quỹ').slice(0, 120),
      member_kind: 'REAL',
      base_role: 'OWNER',
      default_weight: 1,
      sponsored_by_member_id: '',
      sub_group_id: '',
      claim_token: '',
      status: 'ACTIVE',
      merged_into_member_id: '',
      payment_bank_bin: '',
      payment_account_no: '',
      payment_account_name: '',
      ...(cleanEmail ? { email: cleanEmail } : {}),
      created_at: now,
    };
    queuedWrites.push({
      path: ['workspaces', newWsId, 'members', fallbackOwnerId],
      data: ownerMem as unknown as Record<string, unknown>,
    });
  } else {
    for (let idx = 0; idx < srcMembers.length; idx++) {
      const m = srcMembers[idx];
      const newMid = detMemberIds[idx];
      const isImportingOwner = m.id === ownerMemberOldId;
      const nextRole: WorkspaceMember['base_role'] = isImportingOwner
        ? 'OWNER'
        : m.base_role === 'OWNER'
          ? 'ADMIN'
          : m.base_role || 'MEMBER';
      const rawUid = String(m.user_id || '').slice(0, 128);
      const nextUid: string = isImportingOwner
        ? currentUid
        : rawUid === LOCAL_USER_UID
          ? ''
          : rawUid;
      const nextEmail = isImportingOwner
        ? cleanEmail || String(m.email || '').trim().toLowerCase().slice(0, 200)
        : String(m.email || '').trim().toLowerCase().slice(0, 200);
      const rawAvatar = String(m.avatar_url || '').trim().slice(0, 500);
      const safeAvatar = /^https:\/\//i.test(rawAvatar) ? rawAvatar : '';

      if (
        nextUid &&
        nextUid !== '__proto__' &&
        nextUid !== 'constructor' &&
        nextUid !== 'prototype' &&
        /^[a-zA-Z0-9_-]+$/.test(nextUid) &&
        finalMemberUids.size < 50
      ) {
        finalMemberUids.add(nextUid);
        if (nextUid !== currentUid) {
          finalMemberRoles[nextUid] = nextRole;
        }
      }
      if (nextEmail && nextEmail.includes('@') && finalMemberEmails.size < 50) {
        finalMemberEmails.add(nextEmail);
      }

      const mappedSubGroupIds = normalizeSubGroupIds(
        getMemberSubGroupIds(m as Partial<WorkspaceMember> as WorkspaceMember).map(
          (gid) => subGroupIdMap.get(gid) ?? '',
        ),
      );
      const secretClaimToken = nextUid ? '' : String(m.claim_token || generateToken(16)).slice(0, 128);
      const cleanMem: Record<string, unknown> = {
        id: newMid,
        workspace_id: newWsId,
        user_id: nextUid,
        display_name: String(m.display_name || 'Thành viên').slice(0, 120),
        member_kind: nextUid
          ? 'REAL'
          : m.member_kind === 'VIRTUAL_GROUP'
            ? 'VIRTUAL_GROUP'
            : 'VIRTUAL_INDIVIDUAL',
        base_role: nextRole,
        default_weight: Math.min(100, Math.max(0.5, Number(m.default_weight) || 1)),
        sponsored_by_member_id: mapMember(m.sponsored_by_member_id),
        sub_group_id: mappedSubGroupIds[0] || '',
        claim_token: '',
        status:
          m.status === 'ACTIVE' || m.status === 'MERGED' || m.status === 'ANONYMIZED' || m.status === 'EXITED'
            ? m.status
            : 'ACTIVE',
        merged_into_member_id: mapMember(m.merged_into_member_id),
        payment_bank_bin: String(m.payment_bank_bin || '').slice(0, 16),
        payment_account_no: String(m.payment_account_no || '').slice(0, 32),
        payment_account_name: String(m.payment_account_name || '').slice(0, 120),
        created_at: parseIso(m.created_at, now),
      };
      if (mappedSubGroupIds.length > 1) cleanMem.sub_group_ids = mappedSubGroupIds;
      if (nextEmail) cleanMem.email = nextEmail;
      if (safeAvatar) cleanMem.avatar_url = safeAvatar;

      queuedWrites.push({ path: ['workspaces', newWsId, 'members', newMid], data: cleanMem });
      if (secretClaimToken && /^[a-zA-Z0-9_-]{12,128}$/.test(secretClaimToken)) {
        queuedWrites.push({
          path: ['workspaces', newWsId, 'member_secrets', newMid],
          data: {
            id: newMid,
            workspace_id: newWsId,
            claim_token: secretClaimToken,
            created_at: cleanMem.created_at,
          },
        });
      }
    }
  }

  for (let idx = 0; idx < srcSubGroups.length; idx++) {
    const sg = srcSubGroups[idx];
    const newSgId = detSubGroupIds[idx];
    queuedWrites.push({
      path: ['workspaces', newWsId, 'sub_groups', newSgId],
      data: {
        id: newSgId,
        workspace_id: newWsId,
        name: String(sg.name || 'Nhóm nhỏ').slice(0, 120),
        kind: sg.kind === 'DEPARTMENT' || sg.kind === 'FAMILY_UNIT' || sg.kind === 'GROUP' ? sg.kind : 'GROUP',
        leader_member_id: mapMember(sg.leader_member_id),
        budget_cap: Math.max(0, Math.round(Number(sg.budget_cap) || 0)),
        created_at: parseIso(sg.created_at, now),
      },
    });
  }

  for (let idx = 0; idx < srcFunds.length; idx++) {
    const f = srcFunds[idx];
    const newFid = detFundIds[idx];
    queuedWrites.push({
      path: ['workspaces', newWsId, 'funds', newFid],
      data: {
        id: newFid,
        workspace_id: newWsId,
        name: String(f.name || 'Quỹ chung').slice(0, 120),
        code: String(f.code || 'MAIN').slice(0, 24),
        budget_cap: Math.max(0, Math.round(Number(f.budget_cap) || 0)),
        sub_group_id: f.sub_group_id ? subGroupIdMap.get(f.sub_group_id) ?? '' : '',
        is_active: f.is_active !== false,
        created_at: parseIso(f.created_at, now),
      },
    });
  }

  for (let idx = 0; idx < srcFundPerms.length; idx++) {
    const fp = srcFundPerms[idx];
    const newFpId = deterministicRestoreDocId('fp', newWsId, `${fp.fund_id || ''}:${fp.member_id || ''}:${idx}`);
    queuedWrites.push({
      path: ['workspaces', newWsId, 'fund_permissions', newFpId],
      data: {
        id: newFpId,
        workspace_id: newWsId,
        fund_id: fp.fund_id ? fundIdMap.get(fp.fund_id) ?? '' : '',
        member_id: mapMember(fp.member_id),
        role:
          fp.role === 'TREASURER' || fp.role === 'APPROVER' || fp.role === 'CONTRIBUTOR' || fp.role === 'VIEWER'
            ? fp.role
            : 'VIEWER',
        created_at: parseIso(fp.created_at, now),
      },
    });
  }

  for (let idx = 0; idx < srcAccounts.length; idx++) {
    const a = srcAccounts[idx];
    const newAccId = detAccIds[idx];
    queuedWrites.push({
      path: ['workspaces', newWsId, 'payment_accounts', newAccId],
      data: {
        id: newAccId,
        workspace_id: newWsId,
        name: String(a.name || 'Tài khoản').slice(0, 120),
        account_type: a.account_type === 'CASH' || a.account_type === 'BANK' || a.account_type === 'EWALLET' ? a.account_type : 'BANK',
        bank_bin: String(a.bank_bin || '').slice(0, 16),
        bank_name: String(a.bank_name || '').slice(0, 80),
        account_number: String(a.account_number || '').slice(0, 32),
        account_holder: String(a.account_holder || '').slice(0, 120),
        opening_balance: Math.round(Number(a.opening_balance) || 0),
        currency: String(a.currency || baseCurrency).slice(0, 8),
        created_at: parseIso(a.created_at, now),
      },
    });
  }

  const cyclesToFinalize: Array<{ newCycleId: string; status: Cycle['status']; closed_at: string }> = [];
  let fallbackCycleId = '';

  if (srcCycles.length === 0) {
    fallbackCycleId = deterministicRestoreDocId('cyc', newWsId, '__fallback__');
    queuedWrites.push({
      path: ['workspaces', newWsId, 'cycles', fallbackCycleId],
      data: {
        id: fallbackCycleId,
        workspace_id: newWsId,
        name: 'Kỳ mặc định',
        code: 'KY01',
        status: 'OPEN',
        settlement_mode: initialWsDoc.default_settlement_mode,
        rollover_mode: initialWsDoc.default_rollover_mode,
        public_token: generateToken(20),
        privacy_masked: DEFAULT_CYCLE_PRIVACY_MASKED,
        opening_pool_balance: 0,
        source_cycle_id: '',
        start_date: getLocalTodayIso(),
        end_date: '',
        closed_at: '',
        created_at: now,
      },
    });
  } else {
    for (let idx = 0; idx < srcCycles.length; idx++) {
      const c = srcCycles[idx];
      const newCid = detCycleIds[idx];
      if (!fallbackCycleId) fallbackCycleId = newCid;
      const origStatus: Cycle['status'] =
        c.status === 'OPEN' || c.status === 'SETTLING' || c.status === 'CLOSED' ? c.status : 'OPEN';
      if (origStatus !== 'OPEN') {
        cyclesToFinalize.push({
          newCycleId: newCid,
          status: origStatus,
          closed_at: String(c.closed_at || (origStatus === 'CLOSED' ? now : '')).slice(0, 64),
        });
      }
      queuedWrites.push({
        path: ['workspaces', newWsId, 'cycles', newCid],
        data: {
          id: newCid,
          workspace_id: newWsId,
          name: String(c.name || 'Kỳ quỹ').slice(0, 120),
          code: String(c.code || 'KY01').slice(0, 24),
          status: 'OPEN',
          settlement_mode:
            c.settlement_mode === 'POOL_ONLY' || c.settlement_mode === 'P2P_ONLY' || c.settlement_mode === 'HYBRID'
              ? c.settlement_mode
              : initialWsDoc.default_settlement_mode,
          rollover_mode:
            c.rollover_mode === 'FULL_ROLLOVER' ||
            c.rollover_mode === 'POOL_ONLY_ROLLOVER' ||
            c.rollover_mode === 'PARTIAL_ROLLOVER'
              ? c.rollover_mode
              : initialWsDoc.default_rollover_mode,
          public_token: generateToken(20),
          privacy_masked: Boolean(c.privacy_masked),
          opening_pool_balance: Math.round(Number(c.opening_pool_balance) || 0),
          source_cycle_id: c.source_cycle_id ? cycleIdMap.get(c.source_cycle_id) ?? '' : '',
          start_date: String(c.start_date || getLocalTodayIso()).slice(0, 32),
          end_date: String(c.end_date || '').slice(0, 32),
          closed_at: '',
          created_at: parseIso(c.created_at, now),
        },
      });
    }
  }

  await flushWrites(queuedWrites, 'MEMBERS', 'Đang khôi phục thành viên, quỹ & kỳ quỹ', 20, 45);

  // Phase 3: Restore all transactions (all cycles are currently OPEN, so rules allow create)
  const txWrites: Array<{ path: [string, ...string[]]; data: Record<string, unknown> }> = [];
  const rejectedTxRestores: Array<{ newTxId: string; approvedByMemberId: string }> = [];
  const ownerNewMemberId = memberIdMap.get(ownerMemberOldId) || Array.from(memberIdMap.values())[0] || '';
  let totalExpenseAmount = 0;
  let totalContributionAmount = 0;

  const srcTxById = new Map(srcTxs.map((t) => [t.id, t]));
  sortedTxs.forEach((tx, idx) => {
    const newTxId = detTxIds[idx];
    const mappedCycleId = cycleIdMap.get(tx.cycle_id) || fallbackCycleId;
    const txType = normalizeRestoredTxType(tx.tx_type);
    const baseAmount = Math.max(0, Math.round(Number(tx.base_amount) || 0));
    if (txType === 'EXPENSE' && tx.status === 'APPROVED') totalExpenseAmount += baseAmount;
    if (txType === 'CONTRIBUTION' && tx.status === 'APPROVED') totalContributionAmount += baseAmount;

    const mappedSplits: TransactionSplit[] = Array.isArray(tx.splits)
      ? tx.splits.slice(0, 50).map((sp) => ({
          member_id: mapMember(sp.member_id) || ownerNewMemberId,
          weight: Number(sp.weight) || 1,
          amount:
            tx.transfer_tag === 'CARRY_OVER_IN'
              ? Math.round(Number(sp.amount) || 0)
              : Math.max(0, Math.round(Number(sp.amount) || 0)),
        }))
      : [];

    const payerId = mapMember(tx.payer_member_id) || SYSTEM_POOL_ID;
    const rawCurrency = String(tx.original_currency || baseCurrency).trim().toUpperCase().slice(0, 8);
    const safeOrigCurrency = rawCurrency.length >= 3 ? rawCurrency : baseCurrency;
    const resolvedApprover =
      mapMember(tx.approved_by_member_id) || (tx.status === 'APPROVED' || tx.status === 'REJECTED' ? ownerNewMemberId : '');
    const isRejected = tx.status === 'REJECTED';
    if (isRejected) {
      rejectedTxRestores.push({ newTxId, approvedByMemberId: resolvedApprover });
    }

    txWrites.push({
      path: ['workspaces', newWsId, 'transactions', newTxId],
      data: {
        id: newTxId,
        workspace_id: newWsId,
        cycle_id: mappedCycleId,
        server_seq: Math.max(1, Math.floor(Number(tx.server_seq) || idx + 1)),
        tx_type: txType,
        status: tx.status === 'PENDING' || isRejected ? 'PENDING' : 'APPROVED',
        title: String(tx.title || 'Giao dịch').slice(0, 200),
        notes: String(tx.notes || '').slice(0, 500),
        payer_member_id: payerId,
        fund_id: tx.fund_id ? fundIdMap.get(tx.fund_id) ?? '' : '',
        to_fund_id: tx.to_fund_id ? fundIdMap.get(tx.to_fund_id) ?? '' : '',
        payment_account_id: tx.payment_account_id ? accIdMap.get(tx.payment_account_id) ?? '' : '',
        to_payment_account_id: tx.to_payment_account_id ? accIdMap.get(tx.to_payment_account_id) ?? '' : '',
        original_amount: Math.max(0, Math.round(Number(tx.original_amount ?? baseAmount) || 0)),
        original_currency: safeOrigCurrency,
        exchange_rate: Number(tx.exchange_rate) > 0 ? Number(tx.exchange_rate) : 1,
        base_amount: baseAmount,
        split_mode:
          tx.split_mode === 'EQUAL' ||
          tx.split_mode === 'EXACT_AMOUNT' ||
          tx.split_mode === 'PERCENTAGE' ||
          tx.split_mode === 'WEIGHTED' ||
          tx.split_mode === 'NONE'
            ? tx.split_mode
            : 'NONE',
        splits: mappedSplits,
        parent_transaction_id: tx.parent_transaction_id ? txIdMap.get(tx.parent_transaction_id) ?? '' : '',
        transfer_tag:
          tx.transfer_tag === '' ||
          tx.transfer_tag === 'INTERNAL' ||
          tx.transfer_tag === 'CARRY_OVER_OUT' ||
          tx.transfer_tag === 'CARRY_OVER_IN'
            ? tx.transfer_tag
            : '',
        // Bản sao lưu cũ chưa có system_kind -> đọc lại theo chữ đúng một lần lúc khôi phục.
        system_kind: SYSTEM_KINDS.includes(tx.system_kind as SystemKind)
          ? (tx.system_kind as SystemKind)
          : inferLegacySystemKind(tx),
        parent_tx_type: tx.parent_transaction_id && srcTxById.has(tx.parent_transaction_id)
          ? normalizeRestoredTxType(srcTxById.get(tx.parent_transaction_id)?.tx_type)
          : '',
        e_invoice_tax_code: String(tx.e_invoice_tax_code || '').slice(0, 32),
        e_invoice_number: String(tx.e_invoice_number || '').slice(0, 64),
        receipt_filename: String(tx.receipt_filename || '').slice(0, 200),
        created_by_uid: currentUid,
        created_by_member_id: mapMember(tx.created_by_member_id) || ownerNewMemberId,
        approved_by_member_id: isRejected ? '' : resolvedApprover,
        occurred_at: parseIso(tx.occurred_at, now),
        created_at: parseIso(tx.created_at, now),
        updated_at: parseIso(tx.updated_at, now),
      },
    });
  });

  await flushWrites(txWrites, 'TRANSACTIONS', 'Đang khôi phục sổ giao dịch', 45, 78);

  // Phase 4: Secondary collections (recurring rules, collections, unmatched, settlements, overdue, audit logs)
  const secondaryWrites: Array<{ path: [string, ...string[]]; data: Record<string, unknown> }> = [];

  const fallbackFundId = fundIdMap.values().next().value || '';
  const fallbackAccId = accIdMap.values().next().value || '';
  const restoreTodayIso = getLocalTodayIso();
  const ruleIdMap = new Map<string, string>();

  for (let idx = 0; idx < srcRecurring.length; idx++) {
    const r = srcRecurring[idx];
    const amt = Math.round(Number(r.amount) || 0);
    if (amt <= 0) continue;
    const id = deterministicRestoreDocId('rr', newWsId, `${r.id || ''}:${idx}`);
    if (r.id) ruleIdMap.set(r.id, id);
    const ruleKind: RecurringRule['rule_kind'] =
      r.rule_kind === 'FIXED_EXPENSE' ? 'FIXED_EXPENSE' : 'CONTRIBUTION_CALL';
    const restoredSplitMode: RecurringRule['split_mode'] =
      r.split_mode === 'EQUAL' || r.split_mode === 'WEIGHTED' || r.split_mode === 'NONE'
        ? wsMode === 'GROUP'
          ? r.split_mode
          : 'NONE'
        : wsMode === 'GROUP'
          ? 'EQUAL'
          : 'NONE';
    const nextRun = String(r.next_run_at || '').trim().slice(0, 64) || restoreTodayIso;
    secondaryWrites.push({
      path: ['workspaces', newWsId, 'recurring_rules', id],
      data: {
        id,
        workspace_id: newWsId,
        rule_kind: ruleKind,
        title: String(r.title || '').trim().slice(0, 160) || 'Lịch định kỳ',
        tx_type: ruleKind === 'FIXED_EXPENSE' ? 'EXPENSE' : 'CONTRIBUTION',
        amount: amt,
        currency: String(r.currency || baseCurrency).slice(0, 8),
        fund_id: (r.fund_id ? fundIdMap.get(r.fund_id) : '') || fallbackFundId,
        payment_account_id: (r.payment_account_id ? accIdMap.get(r.payment_account_id) : '') || fallbackAccId,
        payer_member_id: mapMember(r.payer_member_id),
        split_mode: restoredSplitMode,
        cadence:
          r.cadence === 'WEEKLY' || r.cadence === 'MONTHLY' || r.cadence === 'QUARTERLY' || r.cadence === 'PER_CYCLE'
            ? r.cadence
            : 'MONTHLY',
        day_of_period: Math.min(31, Math.max(1, Math.round(Number(r.day_of_period) || 1))),
        next_run_at: nextRun,
        last_run_at: String(r.last_run_at || '').slice(0, 64),
        last_run_cycle_id: r.last_run_cycle_id ? cycleIdMap.get(r.last_run_cycle_id) ?? '' : '',
        is_active: Boolean(r.is_active),
        created_by_member_id: mapMember(r.created_by_member_id) || ownerNewMemberId,
        created_at: parseIso(r.created_at, now),
      },
    });
  }

  for (let idx = 0; idx < srcContribReqs.length; idx++) {
    const cr = srcContribReqs[idx];
    const id = deterministicRestoreDocId('cr', newWsId, `${cr.id || ''}:${idx}`);
    secondaryWrites.push({
      path: ['workspaces', newWsId, 'contribution_requests', id],
      data: {
        id,
        workspace_id: newWsId,
        cycle_id: cycleIdMap.get(cr.cycle_id) || fallbackCycleId,
        member_id: mapMember(cr.member_id),
        fund_id: cr.fund_id ? fundIdMap.get(cr.fund_id) ?? '' : '',
        kind: cr.kind === 'VOLUNTARY' || cr.kind === 'TOP_UP' ? cr.kind : 'FIXED_QUOTA',
        title: String(cr.title || 'Đợt đóng quỹ').slice(0, 160),
        reference_code: String(cr.reference_code || '').slice(0, 48),
        expected_amount: Math.max(0, Math.round(Number(cr.expected_amount) || 0)),
        paid_amount: Math.max(0, Math.round(Number(cr.paid_amount) || 0)),
        prepaid_credit_applied: Math.max(0, Math.round(Number(cr.prepaid_credit_applied) || 0)),
        opening_debt_added: Math.max(0, Math.round(Number(cr.opening_debt_added) || 0)),
        status:
          cr.status === 'UNPAID' || cr.status === 'PARTIAL' || cr.status === 'VERIFYING' || cr.status === 'PAID'
            ? cr.status
            : 'UNPAID',
        due_date: String(cr.due_date || '').slice(0, 32),
        created_at: parseIso(cr.created_at, now),
        ...(cr.recurring_rule_id && ruleIdMap.get(cr.recurring_rule_id)
          ? {
              recurring_rule_id: ruleIdMap.get(cr.recurring_rule_id),
              recurring_period_key: String(cr.recurring_period_key || '')
                .replace(/^cycle:(.*)$/, (_m, cid: string) => `cycle:${cycleIdMap.get(cid) || ''}`)
                .slice(0, 160),
            }
          : {}),
        ...(cr.carried_from_cycle_id && cycleIdMap.get(cr.carried_from_cycle_id)
          ? { carried_from_cycle_id: cycleIdMap.get(cr.carried_from_cycle_id) }
          : {}),
      },
    });
  }

  for (let idx = 0; idx < srcUnmatched.length; idx++) {
    const ui = srcUnmatched[idx];
    const amt = Math.round(Number(ui.amount) || 0);
    if (amt <= 0) continue;
    const id = deterministicRestoreDocId('ui', newWsId, `${ui.id || ''}:${idx}`);
    secondaryWrites.push({
      path: ['workspaces', newWsId, 'unmatched_incoming', id],
      data: {
        id,
        workspace_id: newWsId,
        external_tx_id: String(ui.external_tx_id || id).slice(0, 128),
        provider:
          ui.provider === 'SEPAY' || ui.provider === 'CASSO' || ui.provider === 'PAYOS' || ui.provider === 'CSV'
            ? ui.provider
            : 'CSV',
        amount: amt,
        transfer_content: String(ui.transfer_content || '').slice(0, 300),
        sender_name: String(ui.sender_name || '').slice(0, 120),
        payment_account_id: ui.payment_account_id ? accIdMap.get(ui.payment_account_id) ?? '' : '',
        status: ui.status === 'ALLOCATED' ? 'ALLOCATED' : 'UNMATCHED',
        allocated_at: String(ui.allocated_at || '').slice(0, 64),
        created_at: parseIso(ui.created_at, now),
      },
    });
  }

  for (let idx = 0; idx < srcSettlements.length; idx++) {
    const st = srcSettlements[idx];
    const amt = Math.round(Number(st.amount) || 0);
    if (amt <= 0) continue;
    const id = deterministicRestoreDocId('set', newWsId, `${st.id || ''}:${idx}`);
    secondaryWrites.push({
      path: ['workspaces', newWsId, 'settlement_items', id],
      data: {
        id,
        workspace_id: newWsId,
        cycle_id: cycleIdMap.get(st.cycle_id) || fallbackCycleId,
        from_member_id: mapMember(st.from_member_id) || SYSTEM_POOL_ID,
        to_member_id: mapMember(st.to_member_id) || SYSTEM_POOL_ID,
        amount: amt,
        billing_mode: st.billing_mode === 'ROLLUP' ? 'ROLLUP' : 'SEPARATE',
        algorithm: st.algorithm === 'P2P_MIN_TRANSFERS' ? 'P2P_MIN_TRANSFERS' : 'POOL_SETTLEMENT',
        status: st.status === 'PAID' || st.status === 'ROLLED_OVER' ? st.status : 'PENDING',
        reference_code: String(st.reference_code || '').slice(0, 48),
        paid_at: String(st.paid_at || '').slice(0, 64),
        created_at: parseIso(st.created_at, now),
      },
    });
  }

  for (let idx = 0; idx < srcOverdue.length; idx++) {
    const od = srcOverdue[idx];
    const amt = Math.round(Number(od.amount) || 0);
    if (amt <= 0) continue;
    const id = deterministicRestoreDocId('od', newWsId, `${od.id || ''}:${idx}`);
    secondaryWrites.push({
      path: ['workspaces', newWsId, 'overdue_debts', id],
      data: {
        id,
        workspace_id: newWsId,
        source_cycle_id: od.source_cycle_id ? cycleIdMap.get(od.source_cycle_id) ?? '' : '',
        member_id: mapMember(od.member_id),
        member_name: String(od.member_name || '').slice(0, 120),
        amount: amt,
        status: od.status === 'SETTLED' ? 'SETTLED' : 'OPEN',
        settled_at: String(od.settled_at || '').slice(0, 64),
        created_at: parseIso(od.created_at, now),
      },
    });
  }

  // Restore up to 250 latest audit logs + append a restore audit event
  const logsToRestore = srcAuditLogs.slice(0, 250);
  for (let idx = 0; idx < logsToRestore.length; idx++) {
    const log = logsToRestore[idx];
    const id = deterministicRestoreDocId('aud', newWsId, `${log.id || ''}:${idx}`);
    secondaryWrites.push({
      path: ['workspaces', newWsId, 'audit_logs', id],
      data: {
        id,
        workspace_id: newWsId,
        actor_uid: currentUid,
        actor_member_id: mapMember(log.actor_member_id) || ownerNewMemberId,
        actor_name: String(log.actor_name || options.ownerDisplayName || 'FundHub').slice(0, 120),
        action: String(log.action || 'RESTORE').slice(0, 80),
        entity_type: String(log.entity_type || 'WORKSPACE').slice(0, 64),
        entity_id: String(log.entity_id || newWsId).slice(0, 128),
        old_summary: String(log.old_summary || '').slice(0, 1000),
        new_summary: String(log.new_summary || '').slice(0, 1000),
        created_at: parseIso(log.created_at, now),
      },
    });
  }

  const restoreAuditId = deterministicRestoreDocId('aud', newWsId, '__restore_summary__');
  secondaryWrites.push({
    path: ['workspaces', newWsId, 'audit_logs', restoreAuditId],
    data: {
      id: restoreAuditId,
      workspace_id: newWsId,
      actor_uid: currentUid,
      actor_member_id: ownerNewMemberId,
      actor_name: (options.ownerDisplayName || 'Chủ quỹ').slice(0, 120),
      action: 'LEGACY_IMPORT',
      entity_type: 'WORKSPACE',
      entity_id: newWsId,
      old_summary: '',
      new_summary: `Khôi phục bản sao lưu FundHub (${sortedTxs.length} GD, ${srcCycles.length} kỳ quỹ)`,
      created_at: now,
    },
  });

  await flushWrites(secondaryWrites, 'SETTLEMENTS', 'Đang khôi phục quyết toán & lịch sử', 78, 92);

  // Phase 5: First restore REJECTED transaction statuses while cycles are still OPEN & workspace is single-user,
  // then finalize cycle statuses (chunked <= 400 ops) & final workspace settings.
  onProgress({
    phase: 'COMMITTING',
    message: 'Đang hoàn tất trạng thái kỳ quỹ & phân quyền...',
    percent: 95,
    itemsProcessed: 95,
    totalItems: 100,
  });

  const PHASE5_CHUNK = 400;
  const pendingRejectedRestores = isResume
    ? rejectedTxRestores.filter((item) => existingTxStatuses.get(item.newTxId) !== 'REJECTED')
    : rejectedTxRestores;
  for (let i = 0; i < pendingRejectedRestores.length; i += PHASE5_CHUNK) {
    const slice = pendingRejectedRestores.slice(i, i + PHASE5_CHUNK);
    const rejBatch = writeBatch(db);
    const ts = nowIso();
    for (const item of slice) {
      rejBatch.update(doc(db, 'workspaces', newWsId, 'transactions', item.newTxId), {
        status: 'REJECTED',
        approved_by_member_id: item.approvedByMemberId,
        updated_at: ts,
      });
    }
    await rejBatch.commit();
  }

  const pendingCyclesToFinalize = isResume
    ? cyclesToFinalize.filter((cyc) => existingCycleStatuses.get(cyc.newCycleId) !== cyc.status)
    : cyclesToFinalize;
  for (let i = 0; i < pendingCyclesToFinalize.length; i += PHASE5_CHUNK) {
    const slice = pendingCyclesToFinalize.slice(i, i + PHASE5_CHUNK);
    const cycBatch = writeBatch(db);
    for (const cyc of slice) {
      cycBatch.update(doc(db, 'workspaces', newWsId, 'cycles', cyc.newCycleId), {
        status: cyc.status,
        closed_at: cyc.closed_at,
      });
    }
    await cycBatch.commit();
  }

  const boundedMemberUids = Array.from(finalMemberUids).slice(0, 50);
  if (!boundedMemberUids.includes(currentUid)) {
    boundedMemberUids.unshift(currentUid);
    if (boundedMemberUids.length > 50) {
      boundedMemberUids.length = 50;
    }
  }
  const boundedMemberRoles: typeof finalMemberRoles = {};
  for (const uid of boundedMemberUids) {
    if (finalMemberRoles[uid]) {
      boundedMemberRoles[uid] = finalMemberRoles[uid];
    }
  }
  boundedMemberRoles[currentUid] = 'OWNER';

  const finalWsBatch = writeBatch(db);
  finalWsBatch.update(doc(db, 'workspaces', newWsId), {
    approval_required: wsMode === 'ORGANIZATION' ? true : Boolean(srcWs.approval_required),
    restoring: false,
    archived: options.preserveArchived ? Boolean(srcWs.archived) : false,
    member_uids: boundedMemberUids,
    member_emails: Array.from(finalMemberEmails).slice(0, 50),
    member_roles: boundedMemberRoles,
    updated_at: nowIso(),
  });
  await finalWsBatch.commit();

  onProgress({
    phase: 'COMPLETED',
    message: `Đã khôi phục hoàn tất "${wsName}"!`,
    percent: 100,
    itemsProcessed: 100,
    totalItems: 100,
  });

  return {
    workspaceId: newWsId,
    workspaceName: wsName,
    membersImported: Math.max(1, srcMembers.length),
    cyclesImported: Math.max(1, srcCycles.length),
    transactionsImported: sortedTxs.length,
    totalExpenseAmount,
    totalContributionAmount,
    settlementsImported: srcSettlements.length,
    contributionRequestsImported: srcContribReqs.length,
  };
  } catch (err) {
    if (err instanceof ResumeableRestoreError) throw err;
    throw new ResumeableRestoreError(err, newWsId, wsName);
  }
}


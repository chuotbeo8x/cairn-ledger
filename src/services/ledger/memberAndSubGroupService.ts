import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "../../lib/dataStore.ts";
import { db, handleFirestoreError, OperationType } from "../../lib/firebase.ts";
import {
  BaseRole,
  ContributionRequest,
  Fund,
  LedgerTransaction,
  MemberKind,
  RecurringRule,
  SettlementItem,
  SubGroup,
  SubGroupKind,
  Workspace,
  WorkspaceMember,
} from "../../types/ledger.ts";
import {
  generateId,
  generateToken,
  getMemberSubGroupIds,
  normalizeSubGroupIds,
} from "../../core/ledgerMath.ts";
import {
  appendAuditLog,
  BatchOp,
  commitBatchOperations,
  hasMatchingSubDoc,
  nowIso,
} from "./shared.ts";

function buildMemberSubGroupPatch(
  nextIds: string[],
  hadArrayField: boolean,
): { sub_group_id: string; sub_group_ids?: string[] } {
  const normalized = normalizeSubGroupIds(nextIds);
  return normalized.length > 1 || hadArrayField
    ? { sub_group_id: normalized[0] || '', sub_group_ids: normalized }
    : { sub_group_id: normalized[0] || '' };
}

function assertActiveWorkspaceForMembers(workspace?: Pick<Workspace, 'archived'>): void {
  if (workspace?.archived) {
    throw new Error('Quỹ đã lưu trữ nên không thể thay đổi thành viên hoặc nhóm con.');
  }
}

export async function addWorkspaceMember(params: {
  workspaceId: string;
  workspace?: Pick<Workspace, 'archived'>;
  displayName: string;
  memberKind: MemberKind;
  baseRole: BaseRole;
  defaultWeight: number;
  sponsoredByMemberId: string;
  subGroupId?: string;
  subGroupIds?: string[];
  paymentBankBin?: string;
  paymentAccountNo?: string;
  actor: WorkspaceMember;
}): Promise<WorkspaceMember> {
  assertActiveWorkspaceForMembers(params.workspace);
  const id = generateId('mem');
  const now = nowIso();
  const secretToken = params.memberKind === 'REAL' ? '' : generateToken(14);
  const subGroupPatch = buildMemberSubGroupPatch(
    normalizeSubGroupIds(params.subGroupIds, params.subGroupId),
    false,
  );
  const memberDocForDb: WorkspaceMember = {
    id,
    workspace_id: params.workspaceId,
    user_id: '',
    display_name: params.displayName.trim().slice(0, 120),
    member_kind: params.memberKind,
    base_role: params.baseRole,
    default_weight: Math.max(0.1, Number(params.defaultWeight) || 1),
    sponsored_by_member_id: params.memberKind === 'REAL' ? '' : params.sponsoredByMemberId,
    ...subGroupPatch,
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
  workspace?: Pick<Workspace, 'archived'>;
  sourceMember: WorkspaceMember;
  targetMember: WorkspaceMember;
  contributionRequests: ContributionRequest[];
  settlementItems: SettlementItem[];
  recurringRules?: RecurringRule[];
  actor: WorkspaceMember;
}): Promise<void> {
  assertActiveWorkspaceForMembers(params.workspace);
  if (params.sourceMember.id === params.targetMember.id) {
    throw new Error('Không thể gộp cùng một thành viên.');
  }
  const path = `workspaces/${params.workspaceId}/members/${params.sourceMember.id}`;
  try {
    let rulesToCheck = params.recurringRules;
    if (!rulesToCheck) {
      try {
        const snap = await getDocs(
          query(
            collection(db, 'workspaces', params.workspaceId, 'recurring_rules'),
            where('workspace_id', '==', params.workspaceId),
          ),
        );
        rulesToCheck = snap.docs.map((d) => d.data() as RecurringRule);
      } catch {
        rulesToCheck = [];
      }
    }

    const ops: BatchOp[] = [
      {
        type: 'update',
        ref: doc(db, 'workspaces', params.workspaceId, 'members', params.sourceMember.id),
        data: {
          status: 'MERGED',
          merged_into_member_id: params.targetMember.id,
          claim_token: '',
        },
      },
      {
        type: 'delete',
        ref: doc(db, 'workspaces', params.workspaceId, 'member_secrets', params.sourceMember.id),
      },
    ];
    for (const req of params.contributionRequests) {
      if (req.member_id === params.sourceMember.id) {
        ops.push({
          type: 'update',
          ref: doc(db, 'workspaces', params.workspaceId, 'contribution_requests', req.id),
          data: {
            member_id: params.targetMember.id,
          },
        });
      }
    }
    for (const st of params.settlementItems) {
      if (st.from_member_id === params.sourceMember.id || st.to_member_id === params.sourceMember.id) {
        ops.push({
          type: 'update',
          ref: doc(db, 'workspaces', params.workspaceId, 'settlement_items', st.id),
          data: {
            from_member_id: st.from_member_id === params.sourceMember.id ? params.targetMember.id : st.from_member_id,
            to_member_id: st.to_member_id === params.sourceMember.id ? params.targetMember.id : st.to_member_id,
          },
        });
      }
    }
    for (const rr of rulesToCheck) {
      if (rr.payer_member_id === params.sourceMember.id) {
        ops.push({
          type: 'update',
          ref: doc(db, 'workspaces', params.workspaceId, 'recurring_rules', rr.id),
          data: {
            payer_member_id: params.targetMember.id,
          },
        });
      }
    }
    await commitBatchOperations(ops, 400);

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
  workspace?: Pick<Workspace, 'archived'>;
  member: WorkspaceMember;
  status: 'ACTIVE' | 'EXITED';
  actor: WorkspaceMember;
}): Promise<void> {
  assertActiveWorkspaceForMembers(params.workspace);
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
  workspace?: Pick<Workspace, 'archived'>;
  member: WorkspaceMember;
  actor: WorkspaceMember;
}): Promise<string> {
  assertActiveWorkspaceForMembers(params.workspace);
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
  workspace?: Pick<Workspace, 'archived'>;
  member: WorkspaceMember;
  displayName: string;
  baseRole: BaseRole;
  defaultWeight: number;
  sponsoredByMemberId: string;
  subGroupId?: string;
  subGroupIds?: string[];
  paymentBankBin?: string;
  paymentAccountNo?: string;
  paymentAccountName?: string;
  actor: WorkspaceMember;
}): Promise<void> {
  assertActiveWorkspaceForMembers(params.workspace);
  const cleanName = params.displayName.trim().slice(0, 120);
  if (!cleanName) throw new Error('Tên thành viên không được để trống.');
  const cleanWeight = Math.min(100, Math.max(0.1, Number(params.defaultWeight) || 1));
  const nextRole: BaseRole = params.member.base_role === 'OWNER' ? 'OWNER' : params.baseRole;
  const nextSubGroupIds =
    params.subGroupIds !== undefined
      ? normalizeSubGroupIds(params.subGroupIds)
      : normalizeSubGroupIds(undefined, params.subGroupId);
  const subGroupPatch = buildMemberSubGroupPatch(
    nextSubGroupIds,
    Array.isArray(params.member.sub_group_ids),
  );
  const path = `workspaces/${params.workspaceId}/members/${params.member.id}`;
  try {
    await updateDoc(doc(db, 'workspaces', params.workspaceId, 'members', params.member.id), {
      display_name: cleanName,
      base_role: nextRole,
      default_weight: cleanWeight,
      sponsored_by_member_id: params.sponsoredByMemberId || '',
      ...subGroupPatch,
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
          ...wsData.member_roles,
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
  workspace?: Pick<Workspace, 'archived'>;
  member: WorkspaceMember;
  actor: WorkspaceMember;
}): Promise<void> {
  assertActiveWorkspaceForMembers(params.workspace);
  if (params.member.base_role === 'OWNER') {
    throw new Error('Không thể xóa Chủ quỹ. Hãy chuyển quyền Chủ quỹ trước.');
  }
  const memberId = params.member.id;
  const [asPayer, asCreator, asApprover, hasOverdueDebt, isSubGroupLeader] = await Promise.all([
    hasMatchingSubDoc(params.workspaceId, 'transactions', 'payer_member_id', memberId),
    hasMatchingSubDoc(params.workspaceId, 'transactions', 'created_by_member_id', memberId),
    hasMatchingSubDoc(params.workspaceId, 'transactions', 'approved_by_member_id', memberId),
    hasMatchingSubDoc(params.workspaceId, 'overdue_debts', 'member_id', memberId),
    hasMatchingSubDoc(params.workspaceId, 'sub_groups', 'leader_member_id', memberId),
  ]);
  if (asPayer || asCreator || asApprover) {
    throw new Error(
      'Thành viên này đã phát sinh giao dịch trong sổ cái (bao gồm các kỳ đã đóng). Hãy dùng "Đánh dấu rời nhóm" hoặc "Ẩn danh" để giữ nguyên bất biến kế toán.',
    );
  }
  if (hasOverdueDebt) {
    throw new Error(
      'Thành viên này còn bản ghi công nợ quá hạn liên kỳ. Hãy đánh dấu rời nhóm hoặc tất toán công nợ trước.',
    );
  }
  if (isSubGroupLeader) {
    throw new Error('Thành viên đang làm trưởng nhóm phụ. Hãy đổi trưởng nhóm trước khi xóa.');
  }

  // Fallback check: member only present inside `splits` array without payer/creator/approver fields
  const txSnap = await getDocs(
    query(collection(db, 'workspaces', params.workspaceId, 'transactions'), where('workspace_id', '==', params.workspaceId)),
  );
  const inSplits = txSnap.docs.some((d) => {
    const tx = d.data() as LedgerTransaction;
    return Array.isArray(tx.splits) && tx.splits.some((sp) => sp.member_id === memberId);
  });
  if (inSplits) {
    throw new Error(
      'Thành viên này đã phát sinh giao dịch trong sổ cái (bao gồm các kỳ đã đóng). Hãy dùng "Đánh dấu rời nhóm" hoặc "Ẩn danh" để giữ nguyên bất biến kế toán.',
    );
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
  workspace?: Pick<Workspace, 'archived'>;
  name: string;
  kind: SubGroupKind;
  leaderMemberId: string;
  budgetCap: number;
  memberIds?: string[];
  allMembers?: WorkspaceMember[];
  actor: WorkspaceMember;
}): Promise<SubGroup> {
  assertActiveWorkspaceForMembers(params.workspace);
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
  const memberById = new Map((params.allMembers || []).map((m) => [m.id, m]));
  const buildAddPatch = (memberId: string) => {
    const existing = memberById.get(memberId);
    const nextIds = existing
      ? normalizeSubGroupIds([...getMemberSubGroupIds(existing), id])
      : [id];
    return buildMemberSubGroupPatch(nextIds, Array.isArray(existing?.sub_group_ids));
  };
  try {
    if (uniqueMemberIds.length === 0) {
      await setDoc(doc(db, 'workspaces', params.workspaceId, 'sub_groups', id), sg);
    } else {
      const firstChunk = uniqueMemberIds.slice(0, 400);
      const batch = writeBatch(db);
      batch.set(doc(db, 'workspaces', params.workspaceId, 'sub_groups', id), sg);
      for (const memberId of firstChunk) {
        batch.update(
          doc(db, 'workspaces', params.workspaceId, 'members', memberId),
          buildAddPatch(memberId),
        );
      }
      await batch.commit();
      for (let i = 400; i < uniqueMemberIds.length; i += 400) {
        const extraBatch = writeBatch(db);
        for (const memberId of uniqueMemberIds.slice(i, i + 400)) {
          extraBatch.update(
            doc(db, 'workspaces', params.workspaceId, 'members', memberId),
            buildAddPatch(memberId),
          );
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
  workspace?: Pick<Workspace, 'archived'>;
  subGroup: SubGroup;
  memberIds: string[];
  allMembers: WorkspaceMember[];
  actor: WorkspaceMember;
}): Promise<{ addedCount: number; removedCount: number }> {
  assertActiveWorkspaceForMembers(params.workspace);
  const nextSet = new Set(params.memberIds.filter(Boolean));
  let addedCount = 0;
  let removedCount = 0;
  const updates: Array<{ memberId: string; patch: { sub_group_id: string; sub_group_ids?: string[] } }> = [];

  for (const m of params.allMembers) {
    if (m.status !== 'ACTIVE') continue;
    const isSelected = nextSet.has(m.id);
    const prevIds = getMemberSubGroupIds(m);
    const hasGroup = prevIds.includes(params.subGroup.id);

    if (isSelected && !hasGroup) {
      addedCount += 1;
      const nextIds = normalizeSubGroupIds([...prevIds, params.subGroup.id]);
      updates.push({
        memberId: m.id,
        patch: buildMemberSubGroupPatch(nextIds, Array.isArray(m.sub_group_ids)),
      });
    } else if (!isSelected && hasGroup) {
      removedCount += 1;
      const nextIds = prevIds.filter((gid) => gid !== params.subGroup.id);
      updates.push({
        memberId: m.id,
        patch: buildMemberSubGroupPatch(nextIds, Array.isArray(m.sub_group_ids)),
      });
    }
  }

  if (updates.length === 0) {
    return { addedCount: 0, removedCount: 0 };
  }

  const path = `workspaces/${params.workspaceId}/sub_groups/${params.subGroup.id}`;
  try {
    for (let i = 0; i < updates.length; i += 400) {
      const batch = writeBatch(db);
      for (const u of updates.slice(i, i + 400)) {
        batch.update(doc(db, 'workspaces', params.workspaceId, 'members', u.memberId), u.patch);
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
      newSummary: `${params.subGroup.name}: +${addedCount} / -${removedCount} thành viên`,
    });
    return { addedCount, removedCount };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateSubGroup(params: {
  workspaceId: string;
  workspace?: Pick<Workspace, 'archived'>;
  subGroup: SubGroup;
  name: string;
  leaderMemberId: string;
  budgetCap: number;
  actor: WorkspaceMember;
}): Promise<void> {
  assertActiveWorkspaceForMembers(params.workspace);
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
  workspace?: Pick<Workspace, 'archived'>;
  subGroup: SubGroup;
  actor: WorkspaceMember;
}): Promise<void> {
  assertActiveWorkspaceForMembers(params.workspace);
  const path = `workspaces/${params.workspaceId}/sub_groups/${params.subGroup.id}`;
  try {
    const [memSnap, fundSnap] = await Promise.all([
      getDocs(query(collection(db, 'workspaces', params.workspaceId, 'members'), where('workspace_id', '==', params.workspaceId))),
      getDocs(query(collection(db, 'workspaces', params.workspaceId, 'funds'), where('workspace_id', '==', params.workspaceId))),
    ]);
    const ops: BatchOp[] = [
      {
        type: 'delete',
        ref: doc(db, 'workspaces', params.workspaceId, 'sub_groups', params.subGroup.id),
      },
    ];
    for (const d of memSnap.docs) {
      const m = d.data() as WorkspaceMember;
      const prevIds = getMemberSubGroupIds(m);
      if (prevIds.includes(params.subGroup.id)) {
        const nextIds = prevIds.filter((gid) => gid !== params.subGroup.id);
        ops.push({
          type: 'update',
          ref: d.ref,
          data: buildMemberSubGroupPatch(nextIds, Array.isArray(m.sub_group_ids)),
        });
      }
    }
    for (const d of fundSnap.docs) {
      if ((d.data() as Fund).sub_group_id === params.subGroup.id) {
        ops.push({ type: 'update', ref: d.ref, data: { sub_group_id: '' } });
      }
    }
    await commitBatchOperations(ops, 400);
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


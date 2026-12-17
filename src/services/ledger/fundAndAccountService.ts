import {
  deleteDoc,
  doc,
  setDoc,
  updateDoc,
} from "../../lib/dataStore.ts";
import { db, handleFirestoreError, OperationType } from "../../lib/firebase.ts";
import {
  Fund,
  FundPermission,
  FundRole,
  PaymentAccount,
  Workspace,
  WorkspaceMember,
} from "../../types/ledger.ts";
import {
  generateId,
} from "../../core/ledgerMath.ts";
import {
  appendAuditLog,
  hasMatchingSubDoc,
  nowIso,
} from "./shared.ts";

function assertActiveWorkspaceForFundCatalog(workspace?: Pick<Workspace, 'archived'>): void {
  if (workspace?.archived) {
    throw new Error('Quỹ đã lưu trữ nên không thể thay đổi danh mục quỹ, tài khoản hoặc phân quyền.');
  }
}

export async function addFund(params: {
  workspaceId: string;
  workspace?: Pick<Workspace, 'archived'>;
  name: string;
  code: string;
  budgetCap: number;
  subGroupId: string;
  actor: WorkspaceMember;
}): Promise<Fund> {
  assertActiveWorkspaceForFundCatalog(params.workspace);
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
  workspace?: Pick<Workspace, 'archived'>;
  fund: Fund;
  name: string;
  code: string;
  budgetCap: number;
  subGroupId?: string;
  isActive: boolean;
  actor: WorkspaceMember;
}): Promise<void> {
  assertActiveWorkspaceForFundCatalog(params.workspace);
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
  workspace?: Pick<Workspace, 'archived'>;
  fund: Fund;
  actor: WorkspaceMember;
}): Promise<void> {
  assertActiveWorkspaceForFundCatalog(params.workspace);
  const path = `workspaces/${params.workspaceId}/funds/${params.fund.id}`;
  try {
    const [inTxFrom, inTxTo, inRule, inReq] = await Promise.all([
      hasMatchingSubDoc(params.workspaceId, 'transactions', 'fund_id', params.fund.id),
      hasMatchingSubDoc(params.workspaceId, 'transactions', 'to_fund_id', params.fund.id),
      hasMatchingSubDoc(params.workspaceId, 'recurring_rules', 'fund_id', params.fund.id),
      hasMatchingSubDoc(params.workspaceId, 'contribution_requests', 'fund_id', params.fund.id),
    ]);
    if (inTxFrom || inTxTo || inRule || inReq) {
      throw new Error(
        `Không thể xóa quỹ "${params.fund.name}" vì đang được tham chiếu trong sổ cái, lịch định kỳ hoặc phiếu thu. Hãy tạm ngừng hoạt động thay vì xóa.`,
      );
    }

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
    if (err instanceof Error && err.message.startsWith('Không thể xóa')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function addPaymentAccount(params: {
  workspaceId: string;
  workspace?: Pick<Workspace, 'archived'>;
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
  assertActiveWorkspaceForFundCatalog(params.workspace);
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
  workspace?: Pick<Workspace, 'archived'>;
  account: PaymentAccount;
  name: string;
  bankBin: string;
  bankName: string;
  accountNumber: string;
  accountHolder: string;
  openingBalance: number;
  actor: WorkspaceMember;
}): Promise<void> {
  assertActiveWorkspaceForFundCatalog(params.workspace);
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
  workspace?: Pick<Workspace, 'archived'>;
  account: PaymentAccount;
  actor: WorkspaceMember;
}): Promise<void> {
  assertActiveWorkspaceForFundCatalog(params.workspace);
  const path = `workspaces/${params.workspaceId}/payment_accounts/${params.account.id}`;
  try {
    const [inTxFrom, inTxTo, inRule, inUnmatched] = await Promise.all([
      hasMatchingSubDoc(params.workspaceId, 'transactions', 'payment_account_id', params.account.id),
      hasMatchingSubDoc(params.workspaceId, 'transactions', 'to_payment_account_id', params.account.id),
      hasMatchingSubDoc(params.workspaceId, 'recurring_rules', 'payment_account_id', params.account.id),
      hasMatchingSubDoc(params.workspaceId, 'unmatched_incoming', 'payment_account_id', params.account.id),
    ]);
    if (inTxFrom || inTxTo || inRule || inUnmatched) {
      throw new Error(
        `Không thể xóa tài khoản "${params.account.name}" vì đang được gắn với giao dịch, lịch định kỳ hoặc sao kê ngân hàng.`,
      );
    }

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
    if (err instanceof Error && err.message.startsWith('Không thể xóa')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertFundPermission(params: {
  workspaceId: string;
  workspace?: Pick<Workspace, 'archived'>;
  fundId: string;
  memberId: string;
  role: FundRole;
  actor: WorkspaceMember;
}): Promise<void> {
  assertActiveWorkspaceForFundCatalog(params.workspace);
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
  workspace?: Pick<Workspace, 'archived'>;
  permission: FundPermission;
  actor: WorkspaceMember;
}): Promise<void> {
  assertActiveWorkspaceForFundCatalog(params.workspace);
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


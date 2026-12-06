import type { UserProfile, Workspace } from '../types/ledger.ts';
import type { ImportProgress } from './import/shared.ts';
import {
  importNativeWorkspaceBundle,
  type NativeBackupWorkspaceEntry,
} from './import/nativeBackupService.ts';
import { updateUserProfileDetails } from './ledger/userAndWorkspaceService.ts';
import {
  deleteLocalWorkspace,
  exportLocalUserProfile,
  exportLocalWorkspaceSnapshot,
  listLocalWorkspaces,
} from '../lib/localDocumentDb.ts';
import {
  getLocalSyncedRecords,
  isLocalStorageMode,
  isLocalUserUid,
  type LocalSyncRecord,
  markLocalWorkspaceSynced,
  removeLocalWorkspaceSyncRecord,
} from '../lib/localMode.ts';

export interface LocalWorkspaceSyncCandidate {
  localWorkspaceId: string;
  workspace: Workspace;
  cycleCount: number;
  memberCount: number;
  transactionCount: number;
  totalExpenseAmount: number;
  alreadySyncedRecord?: LocalSyncRecord;
}

export interface SyncLocalWorkspacesParams {
  cloudUid: string;
  cloudEmail?: string;
  cloudDisplayName?: string;
  cloudProfile?: UserProfile | null;
  workspaceIds: string[];
  removeLocalAfterSync: boolean;
  onProgress?: (progress: {
    currentIndex: number;
    totalCount: number;
    currentWorkspaceName: string;
    phaseProgress: ImportProgress;
  }) => void;
}

export interface SyncLocalWorkspacesResult {
  synced: Array<{
    localWorkspaceId: string;
    cloudWorkspaceId: string;
    workspaceName: string;
    transactionCount: number;
  }>;
  failed: Array<{
    localWorkspaceId: string;
    name: string;
    error: string;
  }>;
  profileBankCarriedOver: boolean;
}

export async function inspectLocalWorkspacesForSync(
  cloudUid: string,
): Promise<LocalWorkspaceSyncCandidate[]> {
  if (!cloudUid || isLocalUserUid(cloudUid)) return [];
  const localWorkspaces = await listLocalWorkspaces();
  if (localWorkspaces.length === 0) return [];

  const syncedMap = getLocalSyncedRecords(cloudUid);
  const candidates: LocalWorkspaceSyncCandidate[] = [];

  for (const ws of localWorkspaces) {
    const snap = await exportLocalWorkspaceSnapshot(ws.id);
    if (!snap) continue;
    const totalExpenseAmount = snap.data.transactions
      .filter((tx) => tx.tx_type === 'EXPENSE' && tx.status === 'APPROVED')
      .reduce((sum, tx) => sum + (Number(tx.base_amount) || 0), 0);

    candidates.push({
      localWorkspaceId: ws.id,
      workspace: snap.workspace,
      cycleCount: snap.data.cycles.length,
      memberCount: snap.data.members.length,
      transactionCount: snap.data.transactions.length,
      totalExpenseAmount,
      alreadySyncedRecord: syncedMap[ws.id],
    });
  }

  return candidates;
}

export async function syncLocalWorkspacesToCloud(
  params: SyncLocalWorkspacesParams,
): Promise<SyncLocalWorkspacesResult> {
  if (isLocalStorageMode()) {
    throw new Error('Vui lòng đăng nhập Google trước khi đồng bộ lên đám mây.');
  }
  if (!params.cloudUid || isLocalUserUid(params.cloudUid)) {
    throw new Error('Tài khoản Google chưa sẵn sàng để đồng bộ.');
  }

  const targetIds = Array.from(new Set(params.workspaceIds.filter(Boolean)));
  const synced: SyncLocalWorkspacesResult['synced'] = [];
  const failed: SyncLocalWorkspacesResult['failed'] = [];
  const totalCount = targetIds.length;

  for (let i = 0; i < targetIds.length; i++) {
    const localWsId = targetIds[i];
    const snapshot = await exportLocalWorkspaceSnapshot(localWsId);
    if (!snapshot) {
      failed.push({
        localWorkspaceId: localWsId,
        name: localWsId,
        error: 'Không tìm thấy dữ liệu quỹ trên máy.',
      });
      continue;
    }

    const totalExpenseAmount = snapshot.data.transactions
      .filter((tx) => tx.tx_type === 'EXPENSE' && tx.status === 'APPROVED')
      .reduce((sum, tx) => sum + (Number(tx.base_amount) || 0), 0);

    const entry: NativeBackupWorkspaceEntry = {
      id: snapshot.workspace.id,
      name: snapshot.workspace.name,
      mode: snapshot.workspace.mode,
      currency: snapshot.workspace.base_currency,
      archived: Boolean(snapshot.workspace.archived),
      cycleCount: snapshot.data.cycles.length,
      memberCount: snapshot.data.members.length,
      transactionCount: snapshot.data.transactions.length,
      totalExpenseAmount,
      exportedAt: new Date().toISOString(),
      rawWorkspace: snapshot.workspace,
      rawData: {
        sub_groups: snapshot.data.subGroups,
        members: snapshot.data.members,
        funds: snapshot.data.funds,
        fund_permissions: snapshot.data.fundPermissions,
        payment_accounts: snapshot.data.accounts,
        cycles: snapshot.data.cycles,
        transactions: snapshot.data.transactions,
        recurring_rules: snapshot.data.recurringRules,
        contribution_requests: snapshot.data.contributionRequests,
        unmatched_incoming: snapshot.data.unmatchedIncoming,
        settlement_items: snapshot.data.settlementItems,
        overdue_debts: snapshot.data.overdueDebts,
        audit_logs: snapshot.data.auditLogs,
      },
    };

    try {
      const res = await importNativeWorkspaceBundle({
        entry,
        ownerUid: params.cloudUid,
        ownerEmail: params.cloudEmail,
        ownerDisplayName: params.cloudDisplayName,
        preserveArchived: true,
        onProgress: (phaseProgress) => {
          params.onProgress?.({
            currentIndex: i + 1,
            totalCount,
            currentWorkspaceName: snapshot.workspace.name,
            phaseProgress,
          });
        },
      });

      markLocalWorkspaceSynced(params.cloudUid, localWsId, {
        cloudWorkspaceId: res.workspaceId,
        cloudWorkspaceName: res.workspaceName,
        syncedAt: new Date().toISOString(),
      });

      if (params.removeLocalAfterSync) {
        await deleteLocalWorkspace(localWsId);
        removeLocalWorkspaceSyncRecord(localWsId);
      }

      synced.push({
        localWorkspaceId: localWsId,
        cloudWorkspaceId: res.workspaceId,
        workspaceName: res.workspaceName,
        transactionCount: res.transactionsImported,
      });
    } catch (err) {
      failed.push({
        localWorkspaceId: localWsId,
        name: snapshot.workspace.name,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  let profileBankCarriedOver = false;
  if (synced.length > 0) {
    try {
      const localProfile = await exportLocalUserProfile();
      if (localProfile?.payment_account_no && !params.cloudProfile?.payment_account_no) {
        await updateUserProfileDetails(params.cloudUid, {
          displayName:
            params.cloudProfile?.display_name ||
            params.cloudDisplayName ||
            localProfile.display_name ||
            'Thành viên',
          paymentBankBin: localProfile.payment_bank_bin || '970436',
          paymentAccountNo: localProfile.payment_account_no,
          paymentAccountName: localProfile.payment_account_name || '',
        });
        profileBankCarriedOver = true;
      }
    } catch {
      // Non-fatal personal bank carryover
    }
  }

  return {
    synced,
    failed,
    profileBankCarriedOver,
  };
}

import { pickQrAccount } from "../../core/qrAccount.ts";
import {
  deleteDoc,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  writeBatch,
  cloudArrayUnion,
  cloudDoc,
  cloudGetDoc,
  cloudUpdateDoc,
  cloudWriteBatch,
} from "../../lib/dataStore.ts";
import { auth, db, handleFirestoreError, OperationType } from "../../lib/firebase.ts";
import { isLocalStorageMode } from "../../lib/localMode.ts";
import {
  AuditLog,
  ContributionRequest,
  Cycle,
  ExportBundle,
  Fund,
  FundPermission,
  LedgerTransaction,
  OfflineQueuedTx,
  OverdueDebt,
  PaymentAccount,
  PublicBundleHash,
  PublicCycleProjection,
  RecurringRule,
  SettlementItem,
  SubGroup,
  SyncQuarantine,
  SYSTEM_POOL_ID,
  TxType,
  UnmatchedIncoming,
  UserProfile,
  Workspace,
  WorkspaceInvite,
  WorkspaceMember,
} from "../../types/ledger.ts";
import {
  calculateSplits,
  computeCycleMetrics,
  computeSettlementPlan,
  computeUnpaidContributionSummary,
  generateId,
  generateToken,
  maskAccountNumber,
  maskMemberName,
} from "../../core/ledgerMath.ts";
import { findBankByBin } from "../../core/vietqr.ts";
import { removeOfflineTx } from "../../core/offlineDb.ts";
import {
  appendAuditLog,
  fetchWorkspaceSubCollectionOnce,
  hashClaimToken,
  isFirestorePermissionDenied,
  nowIso,
  WorkspaceHydratedData,
} from "./shared.ts";
import { postLedgerTransaction } from "./transactionService.ts";
import { throwIfSharingLocked } from "./sharingLock.ts";
import { relinkQueuedReceipt } from "../receiptBackup/receiptBackupService.ts";

// ==========================================
// OFFLINE INDEXEDDB SYNC & QUARANTINE
// ==========================================

export interface OfflineQueueFailure {
  client_tx_id: string;
  title: string;
  error: string;
}

export async function flushOfflineQueueToServer(params: {
  workspace: Workspace;
  cycles: Cycle[];
  queue: OfflineQueuedTx[];
  actor: WorkspaceMember;
}): Promise<{ synced: number; quarantined: number; failed: OfflineQueueFailure[] }> {
  if (params.workspace.archived) {
    throw new Error('Quỹ đã lưu trữ nên không thể đồng bộ hàng chờ ngoại tuyến.');
  }
  let synced = 0;
  let quarantined = 0;
  const failed: OfflineQueueFailure[] = [];

  for (const item of params.queue) {
    if (item.workspace_id !== params.workspace.id) continue;
    const targetCycle = params.cycles.find((c) => c.id === item.cycle_id);

    try {
      if (!targetCycle || targetCycle.status !== 'OPEN') {
        // SYNC_CONFLICT -> Quarantine!
        const qId = generateId('qnt');
        const rawPayload = JSON.stringify({
          splits: item.splits,
          split_mode: item.split_mode,
          to_fund_id: item.to_fund_id,
          to_payment_account_id: item.to_payment_account_id,
          original_amount: item.original_amount,
          original_currency: item.original_currency,
          exchange_rate: item.exchange_rate,
          e_invoice_tax_code: item.e_invoice_tax_code,
          e_invoice_number: item.e_invoice_number,
          receipt_filename: item.receipt_filename,
          occurred_at: item.occurred_at,
          notes: item.notes,
        });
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
          ...(rawPayload.length <= 4000 ? { payload_json: rawPayload } : {}),
          created_at: nowIso(),
        };
        try {
          await setDoc(doc(db, 'workspaces', params.workspace.id, 'sync_quarantine', qId), qDoc);
        } catch {
          // Fallback if deployed Firestore rules omit optional payload_json
          const { payload_json: _ignored, ...legacyQDoc } = qDoc;
          await setDoc(doc(db, 'workspaces', params.workspace.id, 'sync_quarantine', qId), legacyQDoc);
        }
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
        const created = await postLedgerTransaction({
          txId: item.client_tx_id,
          workspace: params.workspace,
          cycle: targetCycle,
          actorMember: params.actor,
          txType: item.tx_type,
          title: item.title,
          notes: `${item.notes ? item.notes + ' · ' : ''}Đồng bộ từ giao dịch lưu tạm khi mất mạng`,
          payerMemberId: item.payer_member_id,
          fundId: item.fund_id,
          toFundId: item.to_fund_id,
          paymentAccountId: item.payment_account_id,
          toPaymentAccountId: item.to_payment_account_id,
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
        await relinkQueuedReceipt(item.client_tx_id, created.id);
        synced++;
      }
    } catch (err) {
      failed.push({
        client_tx_id: item.client_tx_id,
        title: item.title,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { synced, quarantined, failed };
}

export async function resolveQuarantinedItem(params: {
  workspace: Workspace;
  quarantined: SyncQuarantine;
  action: 'MOVE_TO_CYCLE' | 'DISCARD';
  targetOpenCycle?: Cycle;
  members: WorkspaceMember[];
  actor: WorkspaceMember;
}): Promise<void> {
  if (params.workspace.archived) {
    throw new Error('Quỹ đã lưu trữ nên không thể xử lý giao dịch ngoại tuyến.');
  }
  if (params.quarantined.status !== 'QUARANTINED') {
    return;
  }
  const qRef = doc(db, 'workspaces', params.workspace.id, 'sync_quarantine', params.quarantined.id);
  const liveSnap = await getDoc(qRef);
  if (liveSnap.exists() && (liveSnap.data() as SyncQuarantine).status !== 'QUARANTINED') {
    return;
  }
  if (params.action === 'MOVE_TO_CYCLE' && params.targetOpenCycle) {
    const qTxType = (params.quarantined.tx_type as TxType) || 'EXPENSE';
    let parsedMeta: Partial<OfflineQueuedTx> | null = null;
    if (params.quarantined.payload_json) {
      try {
        parsedMeta = JSON.parse(params.quarantined.payload_json) as Partial<OfflineQueuedTx>;
      } catch {
        parsedMeta = null;
      }
    }

    let resolvedSplits = Array.isArray(parsedMeta?.splits) ? parsedMeta.splits : [];
    let resolvedSplitMode = parsedMeta?.split_mode || 'NONE';

    if (!parsedMeta) {
      const activeMembers = params.members.filter((m) => m.status === 'ACTIVE');
      if (qTxType === 'EXPENSE' && params.workspace.mode !== 'ORGANIZATION') {
        const splitRes = calculateSplits({
          baseAmount: params.quarantined.base_amount,
          mode: 'EQUAL',
          payerMemberId: params.quarantined.payer_member_id,
          beneficiaries: activeMembers.map((m) => ({ member_id: m.id })),
        });
        resolvedSplits = splitRes.splits;
        resolvedSplitMode = 'EQUAL';
      } else if (qTxType === 'ADVANCE') {
        const advMemberId =
          params.quarantined.payer_member_id && params.quarantined.payer_member_id !== SYSTEM_POOL_ID
            ? params.quarantined.payer_member_id
            : params.actor.id;
        resolvedSplits = advMemberId
          ? [{ member_id: advMemberId, weight: 1, amount: params.quarantined.base_amount }]
          : [];
        resolvedSplitMode = resolvedSplits.length > 0 ? 'EXACT_AMOUNT' : 'NONE';
      } else {
        resolvedSplits = [];
        resolvedSplitMode = 'NONE';
      }
    }

    await postLedgerTransaction({
      txId: params.quarantined.client_tx_id || undefined,
      workspace: params.workspace,
      cycle: params.targetOpenCycle,
      actorMember: params.actor,
      txType: qTxType,
      title: params.quarantined.title,
      notes: parsedMeta?.notes
        ? `${parsedMeta.notes} · Chuyển từ giao dịch lưu tạm`
        : `Chuyển từ giao dịch lưu tạm khi kỳ cũ đã khóa`,
      payerMemberId: params.quarantined.payer_member_id,
      fundId: params.quarantined.fund_id,
      toFundId: parsedMeta?.to_fund_id,
      paymentAccountId: params.quarantined.payment_account_id,
      toPaymentAccountId: parsedMeta?.to_payment_account_id,
      originalAmount: parsedMeta?.original_amount ?? params.quarantined.base_amount,
      originalCurrency: parsedMeta?.original_currency || params.workspace.base_currency,
      exchangeRate: parsedMeta?.exchange_rate && parsedMeta.exchange_rate > 0 ? parsedMeta.exchange_rate : 1,
      baseAmount: params.quarantined.base_amount,
      splitMode: resolvedSplitMode,
      splits: resolvedSplits,
      eInvoiceTaxCode: parsedMeta?.e_invoice_tax_code,
      eInvoiceNumber: parsedMeta?.e_invoice_number,
      receiptFilename: parsedMeta?.receipt_filename,
      occurredAt: parsedMeta?.occurred_at,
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

const publishedPublicTokenCache = new Map<string, boolean>();

export interface PublishPublicCycleParams {
  workspace: Workspace;
  cycle: Cycle;
  members: WorkspaceMember[];
  accounts: PaymentAccount[];
  transactions: LedgerTransaction[];
  contributionRequests?: ContributionRequest[];
  settlementItems?: SettlementItem[];
  privacyMasked?: boolean;
  /** Only persist cycle.privacy_masked back to Firestore when the admin explicitly changed it. */
  persistCyclePrivacy?: boolean;
}

export async function publishPublicCycleProjection(
  params: PublishPublicCycleParams,
): Promise<PublicCycleProjection> {
  if (isLocalStorageMode()) {
    throw new Error('Vui lòng đăng nhập Google để tạo và chia sẻ đường dẫn công khai.');
  }
  if (!params.cycle.public_token || params.cycle.public_token.length < 12) {
    throw new Error('Kỳ quỹ chưa có mã liên kết công khai hợp lệ.');
  }

  const masked = params.privacyMasked ?? params.cycle.privacy_masked;
  if (
    params.persistCyclePrivacy !== false &&
    masked !== params.cycle.privacy_masked &&
    params.cycle.status !== 'CLOSED'
  ) {
    await updateDoc(doc(db, 'workspaces', params.workspace.id, 'cycles', params.cycle.id), {
      privacy_masked: masked,
    });
  }

  const resolvedContributionRequests =
    params.contributionRequests ??
    (params.workspace.mode === 'PERSONAL'
      ? []
      : await fetchWorkspaceSubCollectionOnce<ContributionRequest>(
          params.workspace.id,
          'contribution_requests',
        ).catch(() => []));

  const resolvedSettlementItems =
    params.settlementItems ??
    (params.cycle.status === 'OPEN'
      ? []
      : await fetchWorkspaceSubCollectionOnce<SettlementItem>(
          params.workspace.id,
          'settlement_items',
        ).catch(() => []));

  const metrics = computeCycleMetrics(params.cycle, params.members, params.transactions);
  const bankAcc = pickQrAccount(params.accounts);
  const memberMap = new Map(params.members.map((m) => [m.id, m]));
  const formatPublicMemberName = (memberId: string, fallback = 'Thành viên'): string => {
    if (memberId === SYSTEM_POOL_ID) return 'Quỹ chung';
    const raw = memberMap.get(memberId)?.display_name || fallback;
    return masked ? maskMemberName(raw) : raw;
  };
  const redactPublicTitle = (title: string): string => {
    if (!masked || !title) return title;
    let out = title.replace(/\b0\d{8,10}\b/g, '***');
    for (const m of params.members) {
      const name = (m.display_name || '').trim();
      if (name.length >= 3 && out.toLowerCase().includes(name.toLowerCase())) {
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        out = out.replace(new RegExp(escaped, 'gi'), maskMemberName(name));
      }
    }
    return out;
  };

  const contribDueMap = computeUnpaidContributionSummary({
    cycle: params.cycle,
    members: params.members,
    contributionRequests: resolvedContributionRequests,
  });

  const membersSummary = await Promise.all(
    metrics.member_positions.slice(0, 50).map(async (pos) => {
      const m = memberMap.get(pos.member_id);
      const contribInfo = contribDueMap.get(pos.member_id);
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
        ...(contribInfo && contribInfo.unpaidAmount > 0
          ? { unpaid_contribution_due: contribInfo.unpaidAmount }
          : {}),
        reference_code:
          contribInfo?.referenceCode || `${params.cycle.code} ${pos.member_id.slice(-4).toUpperCase()}`,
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

  const cycleSettlements =
    params.cycle.status !== 'OPEN'
      ? resolvedSettlementItems.filter((s) => s.cycle_id === params.cycle.id)
      : [];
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
            params.workspace.mode === 'ORGANIZATION' || params.cycle.settlement_mode !== 'P2P_ONLY'
              ? 'POOL_SETTLEMENT'
              : 'P2P_MIN_TRANSFERS',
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

  const rawFundAccNo = (bankAcc?.account_number || '').trim();
  const safeFundAccNo = (masked ? maskAccountNumber(rawFundAccNo) : rawFundAccNo).slice(0, 32);
  const rawFundHolder = (bankAcc?.account_holder || '').trim();
  const safeFundHolder = (
    masked && rawFundHolder ? maskMemberName(rawFundHolder) : rawFundHolder
  ).slice(0, 120);
  const projection: PublicCycleProjection = {
    public_token: params.cycle.public_token.trim().slice(0, 64),
    workspace_id: params.workspace.id,
    workspace_name: params.workspace.name.trim().slice(0, 120),
    workspace_mode: params.workspace.mode,
    cycle_id: params.cycle.id,
    cycle_name: params.cycle.name.trim().slice(0, 120),
    cycle_code: params.cycle.code.trim().slice(0, 24),
    cycle_status: params.cycle.status,
    base_currency: params.workspace.base_currency.trim().slice(0, 8),
    privacy_masked: masked,
    pool_balance: Math.round(metrics.pool_balance),
    total_contributions: Math.max(0, Math.round(metrics.total_contributions)),
    total_expenses: Math.max(0, Math.round(metrics.total_expenses)),
    bank_bin: masked ? '' : (bankAcc?.bank_bin || '').trim().slice(0, 16),
    bank_name: (bankAcc?.bank_name || bankAcc?.name || '').trim().slice(0, 80),
    account_number: safeFundAccNo,
    account_holder: safeFundHolder,
    members_summary: membersSummary,
    recent_transactions: recentTxs,
    settlement_transfers: settlementTransfers,
    updated_at: nowIso(),
  };

  try {
    await setDoc(doc(db, 'public_cycles', projection.public_token), projection);
  } catch (err) {
    await throwIfSharingLocked(err, projection.workspace_id);
    if (isFirestorePermissionDenied(err)) {
      throw new Error(
        'Firestore từ chối ghi trang chia sẻ (cần quyền OWNER/ADMIN và phải deploy firestore.rules mới nhất lên database).',
      );
    }
    throw err;
  }
  publishedPublicTokenCache.set(params.cycle.public_token, true);
  return projection;
}

/**
 * Refreshes an already-published public cycle snapshot in the background.
 * Cycles that have never been shared are skipped with zero Firestore writes.
 */
export async function refreshPublicCycleIfPublished(
  params: Omit<PublishPublicCycleParams, 'persistCyclePrivacy'>,
): Promise<boolean> {
  if (isLocalStorageMode()) return false;
  const token = params.cycle?.public_token || '';
  if (token.length < 12) return false;
  if (!publishedPublicTokenCache.has(token)) {
    const snap = await getDoc(doc(db, 'public_cycles', token));
    publishedPublicTokenCache.set(token, snap.exists());
  }
  if (!publishedPublicTokenCache.get(token)) return false;
  await publishPublicCycleProjection({
    ...params,
    privacyMasked: params.privacyMasked ?? params.cycle.privacy_masked,
    persistCyclePrivacy: false,
  });
  return true;
}

export async function fetchPublicCycle(publicToken: string): Promise<PublicCycleProjection | null> {
  const clean = publicToken.trim();
  if (!/^[a-zA-Z0-9_-]{12,64}$/.test(clean)) return null;
  const snap = await cloudGetDoc(cloudDoc(db, 'public_cycles', clean));
  if (!snap.exists()) return null;
  publishedPublicTokenCache.set(clean, true);
  return snap.data() as PublicCycleProjection;
}

export async function claimVirtualMemberViaMagicLink(params: {
  workspaceId: string;
  memberId: string;
  claimToken: string;
  targetRole?: 'MEMBER' | 'VIEWER';
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Chưa đăng nhập tài khoản.');
  const cleanToken = params.claimToken.trim();
  if (cleanToken.length < 12) {
    throw new Error('Mã xác thực liên kết tài khoản không hợp lệ.');
  }
  const safeRole: 'MEMBER' | 'VIEWER' = params.targetRole === 'VIEWER' ? 'VIEWER' : 'MEMBER';
  const batch = cloudWriteBatch(db);
  batch.update(cloudDoc(db, 'workspaces', params.workspaceId, 'members', params.memberId), {
    user_id: uid,
    member_kind: 'REAL',
    claim_token: '',
    claimed_with_token: cleanToken,
  });
  batch.delete(cloudDoc(db, 'workspaces', params.workspaceId, 'member_secrets', params.memberId));
  batch.update(cloudDoc(db, 'workspaces', params.workspaceId), {
    member_uids: cloudArrayUnion(uid),
    [`member_roles.${uid}`]: safeRole,
    last_claimed_member_id: params.memberId,
    updated_at: nowIso(),
  });
  try {
    await batch.commit();
  } catch (err) {
    if (isFirestorePermissionDenied(err)) {
      let alreadyMember = false;
      let workspaceFull = false;
      try {
        const wsSnap = await cloudGetDoc(cloudDoc(db, 'workspaces', params.workspaceId));
        alreadyMember = wsSnap.exists();
        const wsData = wsSnap.data() as Workspace | undefined;
        workspaceFull = Boolean(
          wsData && Array.isArray(wsData.member_uids) && wsData.member_uids.length >= 50 && !wsData.member_uids.includes(uid),
        );
      } catch {
        // Non-member cannot read workspace doc
      }
      if (workspaceFull) {
        throw new Error('Không gian quỹ đã đạt giới hạn tối đa 50 tài khoản Google liên kết.');
      }
      if (alreadyMember) {
        throw new Error(
          'Tài khoản Google này đã là thành viên của quỹ nên không thể nhận thêm thành viên ảo (hãy dùng đúng tài khoản Google của người nhận).',
        );
      }
      throw new Error('Liên kết nhận tài khoản đã được sử dụng, hết hạn hoặc không hợp lệ.');
    }
    throw err;
  }

  // Inherit personal payout bank info from /users/{uid} if the claimed member record has none yet
  try {
    const [userSnap, memSnap] = await Promise.all([
      cloudGetDoc(cloudDoc(db, 'users', uid)),
      cloudGetDoc(cloudDoc(db, 'workspaces', params.workspaceId, 'members', params.memberId)),
    ]);
    if (userSnap.exists() && memSnap.exists()) {
      const prof = userSnap.data() as UserProfile;
      const mem = memSnap.data() as WorkspaceMember;
      if (prof.payment_account_no && !mem.payment_account_no) {
        await cloudUpdateDoc(cloudDoc(db, 'workspaces', params.workspaceId, 'members', params.memberId), {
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
    const snap = await cloudGetDoc(cloudDoc(db, 'workspace_invites', clean));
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
  if (isLocalStorageMode()) {
    throw new Error('Vui lòng đăng nhập Google để tạo mã QR mời thành viên.');
  }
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
    await throwIfSharingLocked(err, params.workspace.id);
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateWorkspaceJoinInvite(params: {
  joinToken: string;
  /** Có thì báo rõ khi quỹ đang bị khóa chia sẻ. */
  workspaceId?: string;
  defaultRole?: 'MEMBER' | 'VIEWER';
  isActive?: boolean;
}): Promise<void> {
  if (isLocalStorageMode()) {
    throw new Error('Vui lòng đăng nhập Google để cập nhật mã QR mời thành viên.');
  }
  const clean = params.joinToken.trim();
  const path = `workspace_invites/${clean}`;
  const patch: Record<string, unknown> = { updated_at: nowIso() };
  if (params.defaultRole) patch.default_role = params.defaultRole;
  if (typeof params.isActive === 'boolean') patch.is_active = params.isActive;
  try {
    await updateDoc(doc(db, 'workspace_invites', clean), patch);
  } catch (err) {
    if (params.isActive === true) await throwIfSharingLocked(err, params.workspaceId);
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
  if (isLocalStorageMode()) {
    throw new Error('Vui lòng đăng nhập Google để đổi mã QR mời thành viên.');
  }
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
    await throwIfSharingLocked(err, params.workspace.id);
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
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Chưa đăng nhập tài khoản.');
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

  if (invite.member_count >= 50) {
    throw new Error('Không gian quỹ đã đạt giới hạn tối đa 50 tài khoản tham gia.');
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
      const userSnap = await cloudGetDoc(cloudDoc(db, 'users', uid));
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
  const memberRef = cloudDoc(db, 'workspaces', invite.workspace_id, 'members', memberId);
  try {
    let existingMemberSnap = null;
    try {
      existingMemberSnap = await cloudGetDoc(memberRef);
    } catch {
      existingMemberSnap = null;
    }
    const existingMemberData = existingMemberSnap?.exists()
      ? (existingMemberSnap.data() as WorkspaceMember)
      : null;

    const batch = cloudWriteBatch(db);
    if (existingMemberData && (existingMemberData.status === 'EXITED' || existingMemberData.status === 'ANONYMIZED')) {
      batch.update(memberRef, {
        status: 'ACTIVE',
        base_role: invite.default_role,
        display_name: cleanName,
        ...(safeAvatar ? { avatar_url: safeAvatar } : {}),
        user_id: uid,
        member_kind: 'REAL',
        claim_token: '',
        claimed_with_token: cleanToken,
      });
    } else {
      batch.set(memberRef, newMember);
    }
    batch.update(cloudDoc(db, 'workspaces', invite.workspace_id), {
      member_uids: cloudArrayUnion(uid),
      [`member_roles.${uid}`]: invite.default_role,
      last_claimed_member_id: memberId,
      updated_at: now,
    });
    await batch.commit();

    if (invite.default_role !== 'VIEWER' && !isLocalStorageMode()) {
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
  if (isLocalStorageMode()) {
    details.push(
      'Chế độ lưu trên máy: đang kiểm tra khóa bảo vệ của IndexedDB cục bộ (quy tắc bảo mật Firestore sẽ tự động áp dụng khi bạn đồng bộ lên Google).',
    );
  }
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

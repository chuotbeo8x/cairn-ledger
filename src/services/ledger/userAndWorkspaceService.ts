import {
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "../../lib/dataStore.ts";
import { DEFAULT_CYCLE_PRIVACY_MASKED } from "../../core/publicPrivacy.ts";
import { db, handleFirestoreError, OperationType } from "../../lib/firebase.ts";
import { isLocalUserUid, saveLocalDisplayName } from "../../lib/localMode.ts";
import {
  BaseRole,
  Cycle,
  Fund,
  Lang,
  PaymentAccount,
  UserProfile,
  Workspace,
  WorkspaceMember,
  WorkspaceMode,
} from "../../types/ledger.ts";
import {
  generateCycleCodeFromName,
  generateId,
  generateToken,
  getLocalTodayIso,
} from "../../core/ledgerMath.ts";
import {
  appendAuditLog,
  getActiveUid,
  nowIso,
  requireUid,
} from "./shared.ts";

export async function upsertUserProfile(user: {
  uid: string;
  email: string | null;
  displayName: string | null;
}, preferredLang: Lang = 'vi'): Promise<UserProfile> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const now = nowIso();
  const isLocal = isLocalUserUid(user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const existing = snap.data() as UserProfile;
      const nextEmail = isLocal ? '' : (user.email || existing.email || '').slice(0, 200);
      const nextDisplayName = (existing.display_name || user.displayName || 'Thành viên').slice(0, 120);
      if (isLocal) {
        saveLocalDisplayName(nextDisplayName);
      }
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
      email: isLocal ? '' : (user.email || 'user@example.com').slice(0, 200),
      display_name: (user.displayName || user.email?.split('@')[0] || 'Thành viên').slice(0, 120),
      preferred_lang: preferredLang,
      created_at: now,
      updated_at: now,
    };
    if (isLocal) {
      saveLocalDisplayName(profile.display_name);
    }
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
    if (isLocalUserUid(uid)) {
      saveLocalDisplayName(clean);
    }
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
    if (isLocalUserUid(uid)) {
      saveLocalDisplayName(cleanName);
    }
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
  onRestoring?: (restoringWorkspaces: Workspace[]) => void,
) {
  const byUid = new Map<string, Workspace>();
  const byEmail = new Map<string, Workspace>();

  const cleanEmail = (email || '').trim().toLowerCase();
  let emitTimer: ReturnType<typeof setTimeout> | null = null;
  let hasEmitted = false;
  let disposed = false;

  const flushEmit = () => {
    emitTimer = null;
    if (disposed) return;
    hasEmitted = true;
    const merged = new Map<string, Workspace>([...byEmail, ...byUid]);
    const restoringList: Workspace[] = [];
    const list = Array.from(merged.values())
      .filter((w) => {
        if (w.restoring) {
          if (w.owner_uid === uid) {
            restoringList.push(w);
          }
          return false;
        }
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
    if (onRestoring) {
      onRestoring(restoringList.sort((a, b) => b.created_at.localeCompare(a.created_at)));
    }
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
        if (!hasEmitted) {
          flushEmit();
        } else {
          scheduleEmit();
        }
      },
      (error) => {
        if (disposed || !getActiveUid()) return;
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
    if (ws.member_uids.length >= 50 && !ws.member_uids.includes(uid)) {
      return;
    }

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
  const nowDate = new Date();
  const initialMonth = String(nowDate.getMonth() + 1).padStart(2, '0');
  const initialYear = nowDate.getFullYear();
  const initialCycleName = `Chu kỳ Tháng ${initialMonth}/${initialYear}`;
  const cycle: Cycle = {
    id: cycleId,
    workspace_id: wsId,
    name: initialCycleName,
    code: generateCycleCodeFromName(initialCycleName),
    status: 'OPEN',
    settlement_mode: ws.default_settlement_mode,
    rollover_mode: ws.default_rollover_mode,
    public_token: generateToken(16),
    privacy_masked: DEFAULT_CYCLE_PRIVACY_MASKED,
    opening_pool_balance: 0,
    source_cycle_id: '',
    start_date: getLocalTodayIso(),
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
  if (params.targetMember.status !== 'ACTIVE') {
    throw new Error('Người nhận quyền phải là thành viên đang hoạt động.');
  }
  if (params.targetMember.user_id === uid) {
    throw new Error('Bạn hiện đã là Chủ quỹ của không gian này.');
  }
  const wsPath = `workspaces/${params.workspace.id}`;
  const nextMemberUids = Array.from(
    new Set([...params.workspace.member_uids, params.targetMember.user_id]),
  ).slice(0, 50);

  const nextMemberRoles: Record<string, BaseRole> = {
    ...params.workspace.member_roles,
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

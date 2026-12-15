// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Workspace } from '../src/types/ledger';
import { setActiveStorageMode } from '../src/lib/localMode';

const {
  mockDocs,
  mockAuthState,
  failOnCommitNumber,
  snapshotCallbacks,
} = vi.hoisted(() => ({
  mockDocs: new Map<string, Record<string, unknown>>(),
  mockAuthState: {
    currentUser: {
      uid: 'uid_owner_1',
      email: 'owner@example.com',
      displayName: 'Owner',
    } as null | { uid: string; email?: string; displayName?: string },
  },
  failOnCommitNumber: { target: -1, count: 0 },
  snapshotCallbacks: [] as Array<(docs: Array<{ id: string; data: () => Record<string, unknown> }>) => void>,
}));

function cloneVal<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

vi.mock('../src/lib/firebase.ts', () => ({
  db: { __mockDb: true },
  auth: mockAuthState,
}));

vi.mock('../src/core/offlineDb.ts', () => ({
  deleteWorkspaceSnapshotCache: vi.fn(async () => {}),
}));

vi.mock('../src/lib/dataStore.ts', () => ({
  doc: (_ref: unknown, ...segments: string[]) => ({
    __type: 'doc',
    id: segments[segments.length - 1],
    path: segments.join('/'),
  }),
  collection: (_ref: unknown, ...segments: string[]) => ({
    __type: 'collection',
    path: segments.join('/'),
  }),
  query: (
    col: { path: string; __constraints?: Array<{ field: string; op: string; value: unknown }> },
    ...constraints: Array<{ field?: string; op?: string; value?: unknown }>
  ) => ({
    __type: 'query',
    path: col.path,
    __constraints: [
      ...(col.__constraints || []),
      ...constraints.filter((c): c is { field: string; op: string; value: unknown } => Boolean(c && c.field)),
    ],
  }),
  where: (field: string, op: string, value: unknown) => ({ __type: 'where', field, op, value }),
  onSnapshot: (_q: unknown, onNext: (snap: { docs: Array<{ id: string; data: () => Record<string, unknown> }> }) => void) => {
    const notify = () => {
      const wsDocs = Array.from(mockDocs.entries())
        .filter(([k]) => /^workspaces\/[^/]+$/.test(k))
        .map(([k, val]) => ({
          id: k.split('/')[1],
          data: () => cloneVal(val),
        }));
      onNext({ docs: wsDocs });
    };
    const cb = (docs: Array<{ id: string; data: () => Record<string, unknown> }>) => onNext({ docs });
    snapshotCallbacks.push(cb);
    notify();
    return () => {
      const idx = snapshotCallbacks.indexOf(cb);
      if (idx >= 0) snapshotCallbacks.splice(idx, 1);
    };
  },
  getDoc: async (ref: { path: string; id: string }) => {
    const val = mockDocs.get(ref.path);
    return {
      id: ref.id,
      ref,
      exists: () => Boolean(val),
      data: () => (val ? cloneVal(val) : undefined),
    };
  },
  getDocs: async (target: { path: string; __constraints?: Array<{ field: string; op: string; value: unknown }> }) => {
    const constraints = target.__constraints || [];
    const subcolMatch = /^workspaces\/([^/]+)\/[^/]+$/.exec(target.path);
    if (subcolMatch) {
      const wsId = subcolMatch[1];
      const hasWorkspaceFilter = constraints.some(
        (c) => c.field === 'workspace_id' && c.op === '==' && c.value === wsId,
      );
      if (!hasWorkspaceFilter) {
        const err = new Error(`Missing or mismatched workspace_id filter for ${target.path}`);
        (err as Error & { code?: string }).code = 'permission-denied';
        throw err;
      }
    }
    const prefix = `${target.path}/`;
    const docs = Array.from(mockDocs.entries())
      .filter(([k, val]) => {
        if (!k.startsWith(prefix) || k.slice(prefix.length).includes('/')) return false;
        return constraints.every((c) => {
          if (c.op === '==') return val[c.field] === c.value;
          if (c.op === 'array-contains') {
            const arr = val[c.field];
            return Array.isArray(arr) && arr.includes(c.value);
          }
          return true;
        });
      })
      .map(([k, val]) => ({
        id: k.slice(prefix.length),
        ref: { __type: 'doc', id: k.slice(prefix.length), path: k },
        data: () => cloneVal(val),
      }));
    return { empty: docs.length === 0, size: docs.length, docs };
  },
  setDoc: async (ref: { path: string }, data: Record<string, unknown>) => {
    mockDocs.set(ref.path, cloneVal(data));
  },
  deleteDoc: async (ref: { path: string }) => {
    mockDocs.delete(ref.path);
  },
  writeBatch: () => {
    const ops: Array<
      | { type: 'set'; path: string; data: Record<string, unknown> }
      | { type: 'update'; path: string; patch: Record<string, unknown> }
      | { type: 'delete'; path: string }
    > = [];
    return {
      set: (ref: { path: string }, data: Record<string, unknown>) => ops.push({ type: 'set', path: ref.path, data }),
      update: (ref: { path: string }, patch: Record<string, unknown>) => ops.push({ type: 'update', path: ref.path, patch }),
      delete: (ref: { path: string }) => ops.push({ type: 'delete', path: ref.path }),
      commit: async () => {
        failOnCommitNumber.count += 1;
        if (failOnCommitNumber.target === failOnCommitNumber.count) {
          throw new Error('Simulated network failure mid-restore');
        }
        for (const op of ops) {
          if (op.type === 'set') {
            mockDocs.set(op.path, cloneVal(op.data));
          } else if (op.type === 'update') {
            const cur = mockDocs.get(op.path);
            if (!cur) throw new Error(`Missing doc for update: ${op.path}`);
            mockDocs.set(op.path, { ...cur, ...cloneVal(op.patch) });
          } else {
            mockDocs.delete(op.path);
          }
        }
      },
    };
  },
}));

import {
  deleteIncompleteRestoringWorkspace,
  importNativeWorkspaceBundle,
  parseFundHubBackup,
  ResumeableRestoreError,
} from '../src/services/import/nativeBackupService';
import { subscribeUserWorkspaces } from '../src/services/ledger/userAndWorkspaceService';
import { DatabaseImportModal } from '../src/components/DatabaseImportModal';
import { WorkspaceDirectoryView } from '../src/views/WorkspaceDirectoryView';

function buildSampleBackupJson() {
  return {
    schema: 'fundhub.workspace.backup.v1',
    exported_at: '2026-12-10T00:00:00Z',
    workspace: {
      id: 'ws_src_1',
      name: 'Quỹ Du Lịch',
      mode: 'GROUP',
      base_currency: 'VND',
      approval_required: false,
      default_settlement_mode: 'POOL_ONLY',
      default_rollover_mode: 'FULL_ROLLOVER',
      owner_uid: 'uid_owner_1',
      member_uids: ['uid_owner_1'],
      next_server_seq: 3,
      last_claimed_member_id: '',
      archived: false,
      created_at: '2026-11-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    },
    data: {
      sub_groups: [],
      members: [
        {
          id: 'm_1',
          workspace_id: 'ws_src_1',
          user_id: 'uid_owner_1',
          display_name: 'Owner',
          member_kind: 'REAL',
          base_role: 'OWNER',
          default_weight: 1,
          sponsored_by_member_id: '',
          sub_group_id: '',
          claim_token: '',
          status: 'ACTIVE',
          merged_into_member_id: '',
          created_at: '2026-11-01T00:00:00Z',
        },
      ],
      funds: [
        {
          id: 'f_1',
          workspace_id: 'ws_src_1',
          name: 'Quỹ chính',
          code: 'MAIN',
          budget_cap: 0,
          sub_group_id: '',
          is_active: true,
          created_at: '2026-11-01T00:00:00Z',
        },
      ],
      fund_permissions: [],
      payment_accounts: [
        {
          id: 'a_1',
          workspace_id: 'ws_src_1',
          name: 'Vietcombank',
          account_type: 'BANK',
          bank_bin: '970436',
          bank_name: 'VCB',
          account_number: '123456',
          account_holder: 'OWNER',
          opening_balance: 0,
          currency: 'VND',
          created_at: '2026-11-01T00:00:00Z',
        },
      ],
      cycles: [
        {
          id: 'c_1',
          workspace_id: 'ws_src_1',
          name: 'Tháng 11',
          code: 'T11',
          status: 'CLOSED',
          settlement_mode: 'POOL_ONLY',
          rollover_mode: 'FULL_ROLLOVER',
          public_token: 'pub_tok_old',
          privacy_masked: false,
          opening_pool_balance: 0,
          source_cycle_id: '',
          start_date: '2026-11-01',
          end_date: '2026-11-30',
          closed_at: '2026-12-01T00:00:00Z',
          created_at: '2026-11-01T00:00:00Z',
        },
      ],
      transactions: [
        {
          id: 'tx_1',
          workspace_id: 'ws_src_1',
          cycle_id: 'c_1',
          server_seq: 1,
          tx_type: 'CONTRIBUTION',
          status: 'APPROVED',
          title: 'Đóng quỹ đầu kỳ',
          notes: '',
          payer_member_id: 'm_1',
          fund_id: 'f_1',
          to_fund_id: '',
          payment_account_id: 'a_1',
          to_payment_account_id: '',
          original_amount: 500000,
          original_currency: 'VND',
          exchange_rate: 1,
          base_amount: 500000,
          split_mode: 'NONE',
          splits: [],
          parent_transaction_id: '',
          transfer_tag: '',
          system_kind: 'NONE',
          created_by_uid: 'uid_owner_1',
          created_by_member_id: 'm_1',
          approved_by_member_id: 'm_1',
          occurred_at: '2026-11-02',
          created_at: '2026-11-02T00:00:00Z',
          updated_at: '2026-11-02T00:00:00Z',
        },
      ],
      recurring_rules: [],
      contribution_requests: [],
      unmatched_incoming: [],
      settlement_items: [],
      overdue_debts: [],
      audit_logs: [],
    },
  };
}

describe('Atomic backup restore & incomplete workspace recovery', () => {
  beforeEach(() => {
    cleanup();
    setActiveStorageMode('cloud');
    mockDocs.clear();
    snapshotCallbacks.length = 0;
    failOnCommitNumber.target = -1;
    failOnCommitNumber.count = 0;
  });

  it('marks new workspace restoring:true, hides it from active list, resumes without duplicate workspace, and allows clean delete', async () => {
    const parsed = parseFundHubBackup(buildSampleBackupJson());
    const entry = parsed.workspaces[0];

    // Fail on commit #2 (after members/cycles batch #1 succeeded, during transactions batch #2)
    failOnCommitNumber.target = 2;

    let caughtErr: unknown;
    try {
      await importNativeWorkspaceBundle({
        entry,
        ownerUid: 'uid_owner_1',
        ownerEmail: 'owner@example.com',
        ownerDisplayName: 'Owner',
      });
    } catch (err) {
      caughtErr = err;
    }

    expect(caughtErr).toBeInstanceOf(ResumeableRestoreError);
    const partialWsId = (caughtErr as ResumeableRestoreError).workspaceId;

    // Only 1 workspace doc created, and it is marked restoring: true
    const wsEntries = Array.from(mockDocs.entries()).filter(([k]) => /^workspaces\/[^/]+$/.test(k));
    expect(wsEntries).toHaveLength(1);
    expect(wsEntries[0][1].restoring).toBe(true);

    // subscribeUserWorkspaces hides restoring:true workspace from active list and reports it via onRestoring
    const activeSeen: Workspace[][] = [];
    const restoringSeen: Workspace[][] = [];
    const unsub = subscribeUserWorkspaces(
      'uid_owner_1',
      (list) => activeSeen.push(list),
      () => {},
      'owner@example.com',
      (r) => restoringSeen.push(r),
    );
    expect(activeSeen[0]).toHaveLength(0);
    expect(restoringSeen[0]).toHaveLength(1);
    expect(restoringSeen[0][0].id).toBe(partialWsId);
    unsub();

    // Clear simulated failure and resume into the SAME workspaceId
    failOnCommitNumber.target = -1;
    const resumed = await importNativeWorkspaceBundle({
      entry,
      ownerUid: 'uid_owner_1',
      ownerEmail: 'owner@example.com',
      ownerDisplayName: 'Owner',
      resumeWorkspaceId: partialWsId,
    });
    expect(resumed.workspaceId).toBe(partialWsId);

    // Still only 1 workspace, now restoring:false, and zero duplicate txs/cycles/members
    const afterResumeWs = Array.from(mockDocs.entries()).filter(([k]) => /^workspaces\/[^/]+$/.test(k));
    expect(afterResumeWs).toHaveLength(1);
    expect(afterResumeWs[0][1].restoring).toBe(false);

    const txDocs = Array.from(mockDocs.keys()).filter((k) =>
      k.startsWith(`workspaces/${partialWsId}/transactions/`),
    );
    expect(txDocs).toHaveLength(1);

    const cycDocs = Array.from(mockDocs.entries()).filter(([k]) =>
      k.startsWith(`workspaces/${partialWsId}/cycles/`),
    );
    expect(cycDocs).toHaveLength(1);
    expect(cycDocs[0][1].status).toBe('CLOSED');

    // Active workspace cannot be wiped by deleteIncompleteRestoringWorkspace
    await expect(deleteIncompleteRestoringWorkspace(partialWsId)).rejects.toThrow();

    // Create a second interrupted draft and verify deleteIncompleteRestoringWorkspace cleans it completely
    failOnCommitNumber.target = 2;
    failOnCommitNumber.count = 0;
    let draftId = '';
    try {
      await importNativeWorkspaceBundle({
        entry,
        ownerUid: 'uid_owner_1',
        ownerEmail: 'owner@example.com',
        ownerDisplayName: 'Owner',
      });
    } catch (err) {
      draftId = (err as ResumeableRestoreError).workspaceId;
    }
    expect(draftId).not.toBe('');
    expect(Array.from(mockDocs.keys()).some((k) => k.startsWith(`workspaces/${draftId}/`))).toBe(true);

    failOnCommitNumber.target = -1;
    await deleteIncompleteRestoringWorkspace(draftId);
    expect(mockDocs.has(`workspaces/${draftId}`)).toBe(false);
    expect(Array.from(mockDocs.keys()).some((k) => k.startsWith(`workspaces/${draftId}/`))).toBe(false);
  });

  it('DatabaseImportModal lets user Continue into same workspace or Delete incomplete fund on Drive/JSON error', async () => {
    const toastSpy = vi.fn();
    const selectSpy = vi.fn();
    const backup = buildSampleBackupJson();

    failOnCommitNumber.target = 2;

    render(
      <DatabaseImportModal
        isOpen
        userUid="uid_owner_1"
        userEmail="owner@example.com"
        userProfile={null}
        lang="vi"
        initialBackupData={backup}
        onClose={vi.fn()}
        onSelectWorkspace={selectSpy}
        onToast={toastSpy}
      />,
    );

    const importBtn = await screen.findByRole('button', { name: /Khôi phục quỹ này/i });
    fireEvent.click(importBtn);

    const continueBtn = await screen.findByRole('button', { name: /Tiếp tục khôi phục/i });
    expect(screen.getByRole('button', { name: /Xóa quỹ dở/i })).toBeTruthy();

    const wsAfterFail = Array.from(mockDocs.keys()).filter((k) => /^workspaces\/[^/]+$/.test(k));
    expect(wsAfterFail).toHaveLength(1);
    const failedWsId = wsAfterFail[0].split('/')[1];

    // Resume without creating a second workspace
    failOnCommitNumber.target = -1;
    fireEvent.click(continueBtn);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Mở quỹ này ngay/i })).toBeTruthy();
    });
    const wsAfterResume = Array.from(mockDocs.keys()).filter((k) => /^workspaces\/[^/]+$/.test(k));
    expect(wsAfterResume).toHaveLength(1);
    expect(wsAfterResume[0].split('/')[1]).toBe(failedWsId);
    expect(mockDocs.get(wsAfterResume[0])?.restoring).toBe(false);
  });

  it('WorkspaceDirectoryView surfaces hidden restoring workspaces banner with Continue and Delete buttons', () => {
    const onResume = vi.fn();
    const onDelete = vi.fn();
    render(
      <WorkspaceDirectoryView
        workspaces={[]}
        restoringWorkspaces={[
          {
            id: 'ws_half',
            name: 'Quỹ Đang Dở',
            mode: 'GROUP',
            base_currency: 'VND',
            approval_required: false,
            default_settlement_mode: 'POOL_ONLY',
            default_rollover_mode: 'FULL_ROLLOVER',
            owner_uid: 'uid_owner_1',
            member_uids: ['uid_owner_1'],
            next_server_seq: 1,
            last_claimed_member_id: '',
            restoring: true,
            archived: false,
            created_at: '2026-12-10T00:00:00Z',
            updated_at: '2026-12-10T00:00:00Z',
          },
        ]}
        userUid="uid_owner_1"
        lang="vi"
        loading={false}
        onSelectWorkspace={vi.fn()}
        onCreateWorkspace={vi.fn()}
        onImportDb={vi.fn()}
        onResumeRestoringWorkspace={onResume}
        onDeleteRestoringWorkspace={onDelete}
      />,
    );

    const banner = screen.getByTestId('restoring-workspaces-banner');
    expect(banner.textContent).toContain('Quỹ Đang Dở');
    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục khôi phục/i }));
    expect(onResume).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /Xóa quỹ dở/i }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('deleteIncompleteRestoringWorkspace works with real localDocumentDb for restoring=true and rejects restoring=false', async () => {
    vi.resetModules();
    vi.doUnmock('../src/lib/dataStore.ts');
    const localMode = await import('../src/lib/localMode.ts');
    localMode.setActiveStorageMode('local');
    try {
      const dataStore = await import('../src/lib/dataStore.ts');
      const localDb = await import('../src/lib/localDocumentDb.ts');
      const { deleteIncompleteRestoringWorkspace } = await import(
        '../src/services/import/nativeBackupService.ts'
      );

      await dataStore.setDoc(dataStore.doc(null, 'workspaces', 'ws_local_restoring'), {
        id: 'ws_local_restoring',
        name: 'Draft',
        owner_uid: localMode.LOCAL_USER_UID,
        member_uids: [localMode.LOCAL_USER_UID],
        restoring: true,
      });
      await dataStore.setDoc(
        dataStore.doc(null, 'workspaces', 'ws_local_restoring', 'transactions', 'tx_draft'),
        {
          id: 'tx_draft',
          workspace_id: 'ws_local_restoring',
          status: 'APPROVED',
          amount: 1000,
        },
      );
      await dataStore.setDoc(
        dataStore.doc(null, 'workspaces', 'ws_local_restoring', 'audit_logs', 'log_draft'),
        {
          id: 'log_draft',
          workspace_id: 'ws_local_restoring',
          action: 'CREATE',
        },
      );

      await deleteIncompleteRestoringWorkspace('ws_local_restoring');

      expect(
        (await dataStore.getDoc(dataStore.doc(null, 'workspaces', 'ws_local_restoring'))).exists(),
      ).toBe(false);
      expect(
        (
          await dataStore.getDoc(
            dataStore.doc(null, 'workspaces', 'ws_local_restoring', 'transactions', 'tx_draft'),
          )
        ).exists(),
      ).toBe(false);
      expect(
        (
          await dataStore.getDoc(
            dataStore.doc(null, 'workspaces', 'ws_local_restoring', 'audit_logs', 'log_draft'),
          )
        ).exists(),
      ).toBe(false);

      await dataStore.setDoc(dataStore.doc(null, 'workspaces', 'ws_local_active'), {
        id: 'ws_local_active',
        name: 'Active',
        owner_uid: localMode.LOCAL_USER_UID,
        member_uids: [localMode.LOCAL_USER_UID],
        restoring: false,
      });
      await dataStore.setDoc(
        dataStore.doc(null, 'workspaces', 'ws_local_active', 'transactions', 'tx_active'),
        {
          id: 'tx_active',
          workspace_id: 'ws_local_active',
          status: 'APPROVED',
          amount: 2000,
        },
      );
      await dataStore.setDoc(
        dataStore.doc(null, 'workspaces', 'ws_local_active', 'audit_logs', 'log_active'),
        {
          id: 'log_active',
          workspace_id: 'ws_local_active',
          action: 'CREATE',
        },
      );

      await expect(deleteIncompleteRestoringWorkspace('ws_local_active')).rejects.toThrow();
      await expect(
        localDb.localUpdateDoc(localDb.localDoc(null, 'workspaces', 'ws_local_active'), {
          restoring: true,
        }),
      ).rejects.toThrow();
      await expect(
        localDb.localSetDoc(
          localDb.localDoc(null, 'workspaces', 'ws_local_active'),
          { restoring: true },
          { merge: true },
        ),
      ).rejects.toThrow();
      await expect(
        localDb.localDeleteDoc(localDb.localDoc(null, 'workspaces', 'ws_local_active')),
      ).rejects.toThrow();
      await expect(
        localDb.localDeleteDoc(
          localDb.localDoc(null, 'workspaces', 'ws_local_active', 'transactions', 'tx_active'),
        ),
      ).rejects.toThrow();
      await expect(
        localDb.localDeleteDoc(
          localDb.localDoc(null, 'workspaces', 'ws_local_active', 'audit_logs', 'log_active'),
        ),
      ).rejects.toThrow();
      expect(
        (
          await dataStore.getDoc(
            dataStore.doc(null, 'workspaces', 'ws_local_active', 'transactions', 'tx_active'),
          )
        ).exists(),
      ).toBe(true);
      expect(
        (
          await dataStore.getDoc(
            dataStore.doc(null, 'workspaces', 'ws_local_active', 'audit_logs', 'log_active'),
          )
        ).exists(),
      ).toBe(true);
    } finally {
      localMode.setActiveStorageMode('cloud');
      setActiveStorageMode('cloud');
    }
  });
});

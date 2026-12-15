// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockStore = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  collections: new Map<string, Array<{ id: string; data: Record<string, unknown> }>>(),
  healthQueue: [] as Array<
    | { ok: true; health: Record<string, unknown> }
    | { ok: false; status: number; code?: string; message?: string }
  >,
  supportLookupResponse: null as Record<string, unknown> | null,
  locksResponse: { ok: true, items: [], aiBlocked: [] } as Record<string, unknown>,
  pushHistoryResponse: { ok: true, items: [], sentToday: false } as Record<string, unknown>,
  pushPreviewResponse: { ok: true, deviceCount: 4, sentToday: false } as Record<string, unknown>,
}));

const triggerBlobDownloadMock = vi.hoisted(() => vi.fn());

const setDocMock = vi.fn(
  async (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
    const base = opts?.merge ? (mockStore.docs.get(ref.path) ?? {}) : {};
    mockStore.docs.set(ref.path, { ...base, ...data });
  },
);
const updateDocMock = vi.fn(async (ref: { path: string }, patch: Record<string, unknown>) => {
  const existing = mockStore.docs.get(ref.path) ?? {};
  mockStore.docs.set(ref.path, { ...existing, ...patch });
});
const deleteDocMock = vi.fn(async (ref: { path: string }) => {
  mockStore.docs.delete(ref.path);
  const parts = ref.path.split('/');
  if (parts.length === 2) {
    const colName = parts[0];
    const docId = parts[1];
    const items = mockStore.collections.get(colName);
    if (items) {
      mockStore.collections.set(
        colName,
        items.filter((item) => item.id !== docId),
      );
    }
  }
});
const getDocMock = vi.fn(async (ref: { path: string }) => {
  const data = mockStore.docs.get(ref.path);
  return {
    id: ref.path.split('/').pop() || '',
    exists: () => Boolean(data),
    data: () => data,
  };
});
const batchCommitMock = vi.fn(async () => undefined);
const getDocsMock = vi.fn(
  async (q: { path?: string; constraints?: Array<Record<string, unknown>> }) => {
    const path = q?.path || '';
    let rows = [...(mockStore.collections.get(path) ?? [])];
    const constraints = q?.constraints ?? [];
    let orderField: string | null = null;
    let orderDir: string = 'asc';
    for (const c of constraints) {
      if (c.type === 'where') {
        const field = String(c.field);
        const op = String(c.op);
        if (op === '==') {
          rows = rows.filter((r) => r.data[field] === c.value);
        }
      } else if (c.type === 'orderBy') {
        orderField = String(c.field);
        orderDir = String(c.dir || 'asc');
        rows.sort((a, b) => {
          const av = String(a.data[orderField!] ?? '');
          const bv = String(b.data[orderField!] ?? '');
          return orderDir === 'desc' ? bv.localeCompare(av) : av.localeCompare(bv);
        });
      }
    }
    for (const c of constraints) {
      if (c.type === 'startAfter' && orderField) {
        const cursor = String(c.cursor ?? '');
        rows = rows.filter((r) => {
          const v = String(r.data[orderField!] ?? '');
          return orderDir === 'desc' ? v < cursor : v > cursor;
        });
      }
    }
    for (const c of constraints) {
      if (c.type === 'limit' && typeof c.n === 'number') {
        rows = rows.slice(0, c.n);
      }
    }
    return {
      docs: rows.map((r) => ({ id: r.id, data: () => r.data })),
    };
  },
);

const writeBatchMock = vi.fn(() => {
  const ops: Array<() => Promise<void>> = [];
  return {
    set: (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
      ops.push(() => (opts === undefined ? setDocMock(ref, data) : setDocMock(ref, data, opts)));
    },
    update: (ref: { path: string }, patch: Record<string, unknown>) => {
      ops.push(() => updateDocMock(ref, patch));
    },
    delete: (ref: { path: string }) => {
      ops.push(() => deleteDocMock(ref));
    },
    commit: async () => {
      await batchCommitMock();
      for (const op of ops) {
        await op();
      }
    },
  };
});

vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  deleteDoc: (ref: { path: string }) => deleteDocMock(ref),
  deleteField: () => ({ type: 'deleteField' }),
  doc: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  getDoc: (ref: { path: string }) => getDocMock(ref),
  getDocs: (q: { path?: string; constraints?: Array<Record<string, unknown>> }) => getDocsMock(q),
  limit: (n: number) => ({ type: 'limit', n }),
  orderBy: (field: string, dir = 'asc') => ({ type: 'orderBy', field, dir }),
  query: (ref: { path: string }, ...constraints: Array<Record<string, unknown>>) => ({
    path: ref.path,
    constraints,
  }),
  serverTimestamp: () => 'SERVER_TIME',
  setDoc: (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) =>
    opts === undefined ? setDocMock(ref, data) : setDocMock(ref, data, opts),
  startAfter: (cursor: unknown) => ({ type: 'startAfter', cursor }),
  updateDoc: (ref: { path: string }, patch: Record<string, unknown>) => updateDocMock(ref, patch),
  where: (field: string, op: string, value: unknown) => ({ type: 'where', field, op, value }),
  writeBatch: () => writeBatchMock(),
}));

vi.mock('../src/lib/firebase.ts', () => ({
  auth: {
    currentUser: {
      uid: 'uid_admin_1',
      email: 'ghost@fundhub.app',
      getIdToken: async () => 'mock_admin_token',
    },
  },
  db: {},
}));

vi.mock('../src/core/platformBridge.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/core/platformBridge.ts')>();
  return {
    ...actual,
    triggerBlobDownload: (blob: Blob, filename: string) => triggerBlobDownloadMock(blob, filename),
    copyText: async () => true,
  };
});

import {
  buildAdminCsv,
  downloadAdminCsv,
  downloadAdminJson,
  escapeAdminCsvCell,
  groupSystemErrorLogs,
} from '../src/core/adminExport.ts';
import { GhostErrorsTab } from '../src/components/ghost/GhostErrorsTab.tsx';
import { PushSendPanel } from '../src/components/ghost/PushSendPanel.tsx';
import { SupportLookupPanel } from '../src/components/ghost/SupportLookupPanel.tsx';
import { SystemHealthCard } from '../src/components/ghost/SystemHealthCard.tsx';
import { UsageStatsCard } from '../src/components/ghost/UsageStatsCard.tsx';
import { GhostAdminView } from '../src/views/GhostAdminView.tsx';
import { translations } from '../src/i18n/translations.ts';
import { resetSystemAdminCachesForTests, type SystemErrorLogRecord } from '../src/services/systemAdminService.ts';

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(new TextDecoder('utf-8', { ignoreBOM: true }).decode(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob'));
    reader.readAsArrayBuffer(blob);
  });
}

const DEFAULT_HEALTH = {
  checkedAt: '2026-12-15T10:00:00.000Z',
  status: 'healthy',
  statsFresh: true,
  latestStatsDate: '2026-12-14',
  expectedStatsDate: '2026-12-14',
  errorsLast24h: 2,
  newFeedbackCount: 1,
  activeLocksCount: 0,
  aiConfigured: true,
  pushConfigured: true,
  cronConfigured: true,
  webhookConfigured: true,
};

const ERROR_SAMPLES: SystemErrorLogRecord[] = [
  {
    id: 'err_1',
    uid: 'uid_a',
    source: 'Firestore',
    code: 'permission-denied',
    message: 'Missing permissions on doc',
    route: '/app',
    created_at: '2026-12-15T08:00:00.000Z',
  },
  {
    id: 'err_2',
    uid: 'uid_b',
    source: 'Firestore',
    code: 'permission-denied',
    message: 'Missing permissions on doc',
    route: '/app',
    created_at: '2026-12-15T09:30:00.000Z',
  },
  {
    id: 'err_3',
    uid: 'uid_c',
    source: 'Runtime',
    code: 'type-err',
    message: 'Cannot read property foo',
    route: '/reports',
    created_at: '2026-12-15T07:00:00.000Z',
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  mockStore.docs.clear();
  mockStore.collections.clear();
  mockStore.healthQueue = [];
  mockStore.supportLookupResponse = null;
  mockStore.locksResponse = { ok: true, items: [], aiBlocked: [] };
  mockStore.pushHistoryResponse = { ok: true, items: [], sentToday: false };
  mockStore.pushPreviewResponse = { ok: true, deviceCount: 4, sentToday: false };
  resetSystemAdminCachesForTests();

  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: unknown, init?: RequestInit) => {
      const payload = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      const action = payload.action;
      if (action === 'system.health') {
        const next = mockStore.healthQueue.shift();
        if (next) {
          return next.ok
            ? jsonResponse(200, { ok: true, health: next.health })
            : jsonResponse(next.status, {
                ok: false,
                code: next.code ?? 'INTERNAL_ERROR',
                message: next.message ?? 'Health check failed',
              });
        }
        return jsonResponse(200, { ok: true, health: DEFAULT_HEALTH });
      }
      if (action === 'push.history') {
        return jsonResponse(200, mockStore.pushHistoryResponse);
      }
      if (action === 'push.preview') {
        return jsonResponse(200, mockStore.pushPreviewResponse);
      }
      if (action === 'locks.list') {
        return jsonResponse(200, mockStore.locksResponse);
      }
      if (action === 'support.lookup' && mockStore.supportLookupResponse) {
        return jsonResponse(200, mockStore.supportLookupResponse);
      }
      return jsonResponse(404, { ok: false, code: 'NOT_FOUND', message: 'Unhandled action' });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetSystemAdminCachesForTests();
});

describe('adminExport utilities', () => {
  it('escapes quotes and neutralizes CSV formula injection payloads', () => {
    expect(escapeAdminCsvCell(null)).toBe('""');
    expect(escapeAdminCsvCell(undefined)).toBe('""');
    expect(escapeAdminCsvCell('hello "world"')).toBe('"hello ""world"""');
    expect(escapeAdminCsvCell('=CMD()')).toBe('"\'=CMD()"');
    expect(escapeAdminCsvCell('+1234')).toBe('"\'+1234"');
    expect(escapeAdminCsvCell('-1234')).toBe('"\'-1234"');
    expect(escapeAdminCsvCell('@SUM(A1)')).toBe('"\'@SUM(A1)"');
    expect(escapeAdminCsvCell('\tTAB')).toBe('"\'\tTAB"');
    expect(escapeAdminCsvCell('  =HYPERLINK()')).toBe('"\'  =HYPERLINK()"');
  });

  it('builds UTF-8 BOM CSV and triggers CSV/JSON blob downloads', async () => {
    const rows = [
      { id: 'r1', msg: '=SUM(1,2)' },
      { id: 'r2', msg: 'safe "ok"' },
    ];
    const columns = [
      { header: 'ID', value: (r: (typeof rows)[number]) => r.id },
      { header: 'Message', value: (r: (typeof rows)[number]) => r.msg },
    ];

    const csv = buildAdminCsv(columns, rows);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"ID","Message"');
    expect(csv).toContain('"r1","\'=SUM(1,2)"');
    expect(csv).toContain('"r2","safe ""ok"""');

    downloadAdminCsv('errors.csv', columns, rows);
    expect(triggerBlobDownloadMock).toHaveBeenCalledTimes(1);
    const [csvBlob, csvName] = triggerBlobDownloadMock.mock.calls[0] as [Blob, string];
    expect(csvName).toBe('errors.csv');
    expect(csvBlob.type).toContain('text/csv');
    expect(await readBlobText(csvBlob)).toBe(csv);

    downloadAdminJson('errors.json', rows);
    expect(triggerBlobDownloadMock).toHaveBeenCalledTimes(2);
    const [jsonBlob, jsonName] = triggerBlobDownloadMock.mock.calls[1] as [Blob, string];
    expect(jsonName).toBe('errors.json');
    expect(jsonBlob.type).toContain('application/json');
    expect(JSON.parse(await readBlobText(jsonBlob))).toEqual(rows);
  });

  it('groups system error logs by fingerprint, deduplicates users, and sorts descending', () => {
    const groups = groupSystemErrorLogs(ERROR_SAMPLES);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({
      source: 'Firestore',
      code: 'permission-denied',
      count: 2,
      uniqueUids: ['uid_a', 'uid_b'],
      latestAt: '2026-12-15T09:30:00.000Z',
      ids: ['err_1', 'err_2'],
    });
    expect(groups[0].sample.id).toBe('err_2');
    expect(groups[1]).toMatchObject({
      source: 'Runtime',
      count: 1,
      uniqueUids: ['uid_c'],
      ids: ['err_3'],
    });
  });
});

describe('SystemHealthCard', () => {
  it('renders healthy and degraded states, handles refresh, and recovers from load error', async () => {
    mockStore.healthQueue.push(
      { ok: true, health: DEFAULT_HEALTH },
      {
        ok: true,
        health: {
          ...DEFAULT_HEALTH,
          status: 'degraded',
          statsFresh: false,
          latestStatsDate: '2026-12-10',
          expectedStatsDate: '2026-12-12',
          errorsLast24h: 19,
          newFeedbackCount: 4,
          activeLocksCount: 2,
          webhookConfigured: false,
        },
      },
    );

    render(<SystemHealthCard lang="en" />);
    expect(await screen.findByText('Healthy')).toBeTruthy();
    expect(screen.getByText('Latest daily stats up to date')).toBeTruthy();
    expect(screen.getByText('AI Proxy: Configured')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('Attention needed')).toBeTruthy();
    expect(screen.getByText('Missing stats for 2026-12-12')).toBeTruthy();
    expect(screen.getByText('Alert Webhook: Not configured')).toBeTruthy();
    expect(screen.getByText('19')).toBeTruthy();

    cleanup();
    mockStore.healthQueue.push(
      { ok: false, status: 500, message: 'Server error' },
      { ok: true, health: DEFAULT_HEALTH },
    );

    render(<SystemHealthCard lang="en" />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not read server health status.');
    fireEvent.click(within(alert).getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('Healthy')).toBeTruthy();
  });
});

describe('GhostErrorsTab', () => {
  it('supports multi-select bulk delete, grouped delete, CSV/JSON export, and Load More', async () => {
    const onDeleteOne = vi.fn();
    const onBulkDelete = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const onLoadMore = vi.fn();
    const onExportCsv = vi.fn();
    const onExportJson = vi.fn();

    render(
      <GhostErrorsTab
        lang="en"
        canMutate
        errorLogs={ERROR_SAMPLES}
        sourceFilter="ALL"
        loading={false}
        hasMore
        loadingMore={false}
        deletingBulk={false}
        onChangeSourceFilter={vi.fn()}
        onDeleteOne={onDeleteOne}
        onBulkDelete={onBulkDelete}
        onLoadMore={onLoadMore}
        onExportCsv={onExportCsv}
        onExportJson={onExportJson}
      />,
    );

    // Selecting two items preserves selection when onBulkDelete resolves false
    fireEvent.click(screen.getByRole('checkbox', { name: 'err_1' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'err_2' }));
    expect(screen.getByText('2 selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected (2)' }));
    await waitFor(() => expect(onBulkDelete).toHaveBeenCalledWith(['err_1', 'err_2']));
    expect(screen.getByText('2 selected')).toBeTruthy();

    // Select all then delete succeeds and clears selection
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
    expect(screen.getByText('3 selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected (3)' }));
    await waitFor(() => expect(onBulkDelete).toHaveBeenCalledWith(['err_1', 'err_2', 'err_3']));
    await waitFor(() => expect(screen.getByText('0 selected')).toBeTruthy());

    // Exports & Load More
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(onExportCsv).toHaveBeenCalledWith(ERROR_SAMPLES);
    fireEvent.click(screen.getByRole('button', { name: 'Export JSON' }));
    expect(onExportJson).toHaveBeenCalledWith(ERROR_SAMPLES);
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    // Switch to Grouped view and delete group
    fireEvent.click(screen.getByRole('button', { name: 'Grouped' }));
    expect(screen.getByText('2 hits')).toBeTruthy();
    expect(screen.getByText('2 users')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete group (2)' }));
    expect(onBulkDelete).toHaveBeenCalledWith(['err_1', 'err_2']);
  });

  it('hides delete controls in read-only mode while preserving exports', () => {
    render(
      <GhostErrorsTab
        lang="en"
        canMutate={false}
        errorLogs={ERROR_SAMPLES}
        sourceFilter="ALL"
        loading={false}
        hasMore={false}
        loadingMore={false}
        deletingBulk={false}
        onChangeSourceFilter={vi.fn()}
        onDeleteOne={vi.fn()}
        onBulkDelete={vi.fn()}
        onLoadMore={vi.fn()}
        onExportCsv={vi.fn()}
        onExportJson={vi.fn()}
      />,
    );

    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Select all' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete error err_1' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export JSON' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Grouped' }));
    expect(screen.queryByRole('button', { name: 'Delete group (2)' })).toBeNull();
  });
});

describe('GhostAdminView Wave 2 UX, i18n & RBAC', () => {
  function seedCollections() {
    mockStore.collections.set('system_admins', [
      { id: 'uid_admin_1', data: { active: true, email: 'ghost@fundhub.app', role: 'SUPER_ADMIN' } },
      { id: 'uid_support_1', data: { active: true, email: 'support@fundhub.app', role: 'SUPPORT' } },
    ]);
    mockStore.collections.set('system_feedback', [
      {
        id: 'fb_1',
        data: {
          id: 'fb_1',
          uid: 'uid_user',
          category: 'BUG',
          message: 'Receipt attachment preview blank',
          status: 'NEW',
          created_at: '2026-12-15T06:00:00.000Z',
        },
      },
    ]);
    mockStore.collections.set('workspaces', [
      {
        id: 'ws_mig_1',
        data: {
          id: 'ws_mig_1',
          name: 'Legacy Club Fund',
          mode: 'GROUP',
          base_currency: 'VND',
          owner_uid: 'uid_admin_1',
          member_uids: ['uid_admin_1'],
          member_emails: ['owner@club.org'],
          migrated_pending_claim: true,
          archived: false,
          created_at: '2026-12-01T00:00:00.000Z',
          updated_at: '2026-12-10T00:00:00.000Z',
        },
      },
    ]);
    mockStore.collections.set('public_cycles', [
      {
        id: 'pub_en_1',
        data: {
          public_token: 'pub_en_1',
          workspace_id: 'ws_pub',
          workspace_name: 'Public Fund',
          cycle_name: 'Dec 2026',
          privacy_masked: true,
          updated_at: '2026-12-10T00:00:00.000Z',
        },
      },
    ]);
    mockStore.collections.set('workspace_invites', [
      {
        id: 'inv_en_1',
        data: {
          join_token: 'inv_en_1',
          workspace_id: 'ws_pub',
          workspace_name: 'Public Fund',
          inviter_name: 'Alice',
          active: true,
          updated_at: '2026-12-10T00:00:00.000Z',
        },
      },
    ]);
    mockStore.collections.set(
      'system_error_logs',
      ERROR_SAMPLES.map((item) => ({ id: item.id, data: { ...item } })),
    );
    mockStore.docs.set('system_feedback/fb_1', {
      id: 'fb_1',
      status: 'NEW',
    });
    mockStore.docs.set('system_error_logs/err_1', { ...ERROR_SAMPLES[0] });
    mockStore.docs.set('system_error_logs/err_2', { ...ERROR_SAMPLES[1] });
    mockStore.docs.set('system_error_logs/err_3', { ...ERROR_SAMPLES[2] });
  }

  it('renders full English UI for SUPER_ADMIN, saves ai_fallback_model, exports CSV, and confirms grouped error deletion', async () => {
    seedCollections();

    render(
      <GhostAdminView
        user={{ uid: 'uid_admin_1', email: 'ghost@fundhub.app' } as never}
        adminRecord={{ uid: 'uid_admin_1', active: true, email: 'ghost@fundhub.app', role: 'SUPER_ADMIN' }}
        lang="en"
        onExitGhost={() => {}}
      />,
    );

    expect(await screen.findByText('FundHub Ghost Control')).toBeTruthy();
    expect(await screen.findByText('System health')).toBeTruthy();
    expect(screen.getByText('Healthy')).toBeTruthy();

    // Switch to AI & Notices tab and update fallback model
    fireEvent.click(screen.getByRole('button', { name: /AI & Notices/i }));
    const fallbackInput = await screen.findByLabelText(/Fallback Groq Model/i);
    fireEvent.change(fallbackInput, { target: { value: 'llama-3.1-8b-instant' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save system config' }));

    await waitFor(() => {
      expect(setDocMock).toHaveBeenCalledWith(
        { path: 'system_config/global' },
        expect.objectContaining({ ai_fallback_model: 'llama-3.1-8b-instant' }),
        { merge: true },
      );
      expect(setDocMock).toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringMatching(/^system_admin_logs\/adm_/) }),
        expect.objectContaining({ action: 'UPDATE_SYSTEM_CONFIG' }),
      );
    });

    // Switch to Error Telemetry tab -> Export CSV & test ConfirmHost on grouped delete
    fireEvent.click(screen.getByRole('button', { name: /Error Telemetry/i }));
    expect((await screen.findAllByText('Missing permissions on doc')).length).toBe(2);

    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(triggerBlobDownloadMock).toHaveBeenCalledWith(
      expect.any(Blob),
      expect.stringMatching(/^fundhub_errors_\d{4}-\d{2}-\d{2}\.csv$/),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Grouped' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete group (2)' }));

    const cancelDialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(cancelDialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(deleteDocMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Delete group (2)' }));
    const confirmDialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Delete logs' }));

    await waitFor(() => {
      expect(deleteDocMock).toHaveBeenCalledWith({ path: 'system_error_logs/err_1' });
      expect(deleteDocMock).toHaveBeenCalledWith({ path: 'system_error_logs/err_2' });
      expect(setDocMock).toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringMatching(/^system_admin_logs\/adm_/) }),
        expect.objectContaining({ action: 'BULK_DELETE_ERROR_LOGS' }),
      );
    });
  });

  it('enforces SUPPORT read-only UI across tabs while allowing feedback triage', async () => {
    seedCollections();

    render(
      <GhostAdminView
        user={{ uid: 'uid_support_1', email: 'support@fundhub.app' } as never}
        adminRecord={{ uid: 'uid_support_1', active: true, email: 'support@fundhub.app', role: 'SUPPORT' }}
        lang="en"
        onExitGhost={() => {}}
      />,
    );

    expect(await screen.findByText('Read-only · SUPPORT')).toBeTruthy();
    expect(screen.getByText('SUPPORT')).toBeTruthy();

    // Config tab disabled + warning banner shown
    fireEvent.click(screen.getByRole('button', { name: /AI & Notices/i }));
    expect(
      (await screen.findAllByText(translations.en.ghost.portal.superAdminRequired)).length,
    ).toBeGreaterThanOrEqual(2);
    expect((screen.getByLabelText(/Daily limit/i) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText(/Fallback Groq Model/i) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Save system config' }) as HTMLButtonElement).disabled).toBe(true);

    // Migration tab hides import and edit actions
    fireEvent.click(screen.getByRole('button', { name: /Migration & Recovery/i }));
    expect(await screen.findByText('Legacy Club Fund')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Open Legacy DB Importer/i })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit emails / status' })).toBeNull();

    // Shares tab hides revoke, lock, and delete invite actions
    fireEvent.click(screen.getByRole('button', { name: /Public Links & Invites/i }));
    expect(await screen.findByText(/pub_en_1/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Revoke' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Lock' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete invite/i })).toBeNull();

    // Feedback tab STILL lets SUPPORT mark reviewed, while hiding delete
    fireEvent.click(screen.getByRole('button', { name: /Feedback & Bugs/i }));
    expect(await screen.findByText('Receipt attachment preview blank')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete feedback fb_1' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Mark reviewed' }));
    await waitFor(() => {
      expect(updateDocMock).toHaveBeenCalledWith(
        { path: 'system_feedback/fb_1' },
        expect.objectContaining({ status: 'REVIEWED' }),
      );
      expect(setDocMock).toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringMatching(/^system_admin_logs\/adm_/) }),
        expect.objectContaining({ action: 'UPDATE_FEEDBACK', target_id: 'fb_1' }),
      );
    });
  });
});

describe('Ghost component role gating (Wave 2)', () => {
  it('hides Recount button in UsageStatsCard when canRecount is false', async () => {
    mockStore.collections.set('system_stats', [
      {
        id: '2026-12-14',
        data: {
          date: '2026-12-14',
          users_total: 120,
          users_new: 4,
          users_active_1d: 25,
          users_active_7d: 75,
          workspaces_total: 50,
          workspaces_new: 2,
          transactions_new: 45,
          errors_new: 0,
          feedback_new: 1,
          ai_questions: 8,
          computed_at: '2026-12-14T17:01:00.000Z',
          source: 'cron',
        },
      },
    ]);

    render(<UsageStatsCard lang="en" canRecount={false} />);
    expect(await screen.findByText('120')).toBeTruthy();
    expect(screen.queryByRole('button', { name: translations.en.ghost.usageStats.recount })).toBeNull();
  });

  it('shows notice and disables Send in PushSendPanel when canSendPush is false', async () => {
    render(<PushSendPanel lang="en" canSendPush={false} />);
    await screen.findByText(translations.en.ghost.push.historyEmpty);
    expect(screen.getByText(translations.en.ghost.portal.superAdminRequired)).toBeTruthy();

    fireEvent.change(screen.getByLabelText(translations.en.ghost.push.titleVi), {
      target: { value: 'Notice' },
    });
    fireEvent.change(screen.getByLabelText(translations.en.ghost.push.bodyVi), {
      target: { value: 'Maintenance' },
    });
    fireEvent.click(screen.getByRole('button', { name: translations.en.ghost.push.preview }));

    await screen.findByTestId('push-preview');
    const sendButton = screen.getByRole('button', { name: translations.en.ghost.push.send }) as HTMLButtonElement;
    expect(sendButton.disabled).toBe(true);
  });

  it('hides no-code lookup and moderation mutation buttons in SupportLookupPanel when canMutate is false', async () => {
    mockStore.supportLookupResponse = {
      ok: true,
      method: 'code',
      account: {
        uid: 'uid_lan',
        email: 'lan@example.com',
        displayName: 'Lan',
        createdAt: '2026-01-01T00:00:00.000Z',
        lastActiveAt: '2026-12-10T00:00:00.000Z',
        disabled: false,
        isAdmin: false,
        aiBlocked: false,
      },
      workspaces: [
        {
          id: 'ws_1',
          name: 'Family Fund',
          role: 'OWNER',
          memberCount: 3,
          createdAt: '2026-01-05T00:00:00.000Z',
          archived: false,
          hasPublicLink: true,
          hasActiveInvite: false,
          sharingLocked: false,
        },
      ],
      errors: [],
      feedback: [],
      aiToday: 2,
    };

    render(<SupportLookupPanel lang="en" currentUid="uid_support_1" active canMutate={false} />);

    expect(screen.queryByRole('button', { name: translations.en.ghost.support.noCodeToggle })).toBeNull();
    fireEvent.change(screen.getByLabelText(translations.en.ghost.support.codeLabel), {
      target: { value: 'K7Q2MX' },
    });
    fireEvent.click(screen.getByRole('button', { name: translations.en.ghost.support.lookup }));

    expect(await screen.findByTestId('support-lookup-result')).toBeTruthy();
    expect(screen.getByText('lan@example.com')).toBeTruthy();
    expect(screen.getByText('Family Fund')).toBeTruthy();
    expect(screen.queryByRole('button', { name: translations.en.ghost.moderation.lockAccount })).toBeNull();
    expect(screen.queryByRole('button', { name: translations.en.ghost.moderation.blockAi })).toBeNull();
    expect(screen.queryByRole('button', { name: translations.en.ghost.moderation.lockSharing })).toBeNull();
  });
});

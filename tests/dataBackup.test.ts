// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/firebase.ts', () => ({
  auth: { currentUser: null },
  db: {},
}));

import {
  buildDataBackupFileName,
  daysSince,
  fingerprintBackup,
  isBackupDue,
  localDateKey,
  pickBackupsToDelete,
} from '../src/services/dataBackup/dataBackupSchedule.ts';
import {
  backupNowFromTap,
  configureDataBackupForTests,
  downloadDriveBackup,
  getDataBackupState,
  initDataBackup,
  listDriveBackupsFromTap,
  maybeAutoBackup,
  resetDataBackupForTests,
  setDataBackupEnabledFromTap,
  setDataBackupSource,
  UnreadableBackupError,
} from '../src/services/dataBackup/dataBackupService.ts';
import { formatBackupTime } from '../src/services/dataBackup/dataBackupFormat.ts';
import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { DataBackupSection } from '../src/components/dataBackup/DataBackupSection.tsx';
import { DataBackupBanner } from '../src/components/dataBackup/DataBackupBanner.tsx';
import { DriveApiError, DriveClient, type DriveFileListing } from '../src/services/receiptBackup/driveApi.ts';
import { setAccessTokenForTests } from '../src/services/receiptBackup/driveAuth.ts';
import { initReceiptBackup, resetReceiptBackupForTests } from '../src/services/receiptBackup/receiptBackupService.ts';
import { resetReceiptQueueDbForTests } from '../src/services/receiptBackup/receiptQueueDb.ts';
import type { SystemFullJsonParams } from '../src/core/exportEngine.ts';
import type { Workspace } from '../src/types/ledger.ts';

const UID = 'uid_lan';
const DAY = 24 * 60 * 60 * 1000;
// 2026-12-09 10:00 local time.
const T0 = new Date(2026, 11, 9, 10, 0, 0).getTime();

function dateKeyDaysAgo(days: number): string {
  return localDateKey(T0 - days * DAY);
}

describe('data backup schedule', () => {
  it('is due when never checked, and after a day (or a week when weekly)', () => {
    expect(isBackupDue(0, 'daily', T0)).toBe(true);
    expect(isBackupDue(T0 - DAY + 1000, 'daily', T0)).toBe(false);
    expect(isBackupDue(T0 - DAY, 'daily', T0)).toBe(true);
    expect(isBackupDue(T0 - 3 * DAY, 'weekly', T0)).toBe(false);
    expect(isBackupDue(T0 - 7 * DAY, 'weekly', T0)).toBe(true);
  });

  it('counts whole days since the last backup', () => {
    expect(daysSince(0, T0)).toBe(0);
    expect(daysSince(T0 - 2 * DAY - 5000, T0)).toBe(2);
  });

  it('names one file per local day', () => {
    expect(localDateKey(T0)).toBe('2026-12-09');
    expect(buildDataBackupFileName('2026-12-09')).toBe('FundHub-sao-luu-2026-12-09.json');
  });

  it('keeps the 7 newest days plus the newest backup of each of the last 12 months', () => {
    const files = Array.from({ length: 400 }, (_, i) => ({ id: `f${i}`, date: dateKeyDaysAgo(i) }));
    const toDelete = new Set(pickBackupsToDelete(files, T0));
    const kept = files.filter((f) => !toDelete.has(f.id)).map((f) => f.date);

    // 7 newest days
    for (let i = 0; i < 7; i += 1) expect(kept).toContain(dateKeyDaysAgo(i));
    // last day of November 2026 (newest backup that month), and of December 2025 (12th month back)
    expect(kept).toContain('2026-11-30');
    expect(kept).toContain('2026-01-31');
    // 13 months back is gone
    expect(kept).not.toContain('2025-12-31');
    expect(kept).not.toContain(dateKeyDaysAgo(8));
    // 7 daily + 11 earlier months (December is already covered by the daily ones)
    expect(kept).toHaveLength(18);
  });

  it('keeps one file when two share a date', () => {
    const toDelete = pickBackupsToDelete(
      [
        { id: 'a', date: '2026-12-09' },
        { id: 'b', date: '2026-12-09' },
      ],
      T0,
    );
    expect(toDelete).toEqual(['b']);
  });

  it('gives the same fingerprint for the same data at different times', async () => {
    const a = await fingerprintBackup({ exported_at: '2026-12-08T00:00:00Z', summary: { n: 1 } } as never);
    const b = await fingerprintBackup({ exported_at: '2026-12-09T00:00:00Z', summary: { n: 1 } } as never);
    const c = await fingerprintBackup({ exported_at: '2026-12-09T00:00:00Z', summary: { n: 2 } } as never);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('formats the last backup time in plain words', () => {
    expect(formatBackupTime(T0 - 10_000, T0, 'vi')).toBe('vừa xong');
    expect(formatBackupTime(new Date(2026, 11, 9, 8, 5).getTime(), T0, 'vi')).toBe('hôm nay 08:05');
    expect(formatBackupTime(new Date(2026, 11, 8, 21, 5).getTime(), T0, 'vi')).toBe('hôm qua 21:05');
    expect(formatBackupTime(new Date(2026, 11, 3, 21, 5).getTime(), T0, 'vi')).toBe('03/12 21:05');
  });
});

// ---------- Service ----------

interface FakeFile extends DriveFileListing {
  content: string;
}

function fakeDrive() {
  const files: FakeFile[] = [];
  let seq = 0;
  const client = {
    files,
    ensureFolderPath: vi.fn(async () => 'folder_backup'),
    listFilesByAppProperties: vi.fn(async (match: Record<string, string>) =>
      files
        .filter((f) => Object.entries(match).every(([k, v]) => f.appProperties[k] === v))
        .map(({ content: _content, ...rest }) => rest),
    ),
    uploadResumable: vi.fn(
      async (p: { fileId?: string; name?: string; data: ArrayBuffer; appProperties: Record<string, string> }) => {
        if (p.fileId) {
          const existing = files.find((f) => f.id === p.fileId)!;
          existing.content = new TextDecoder().decode(p.data);
          existing.appProperties = p.appProperties;
          return { id: existing.id, name: existing.name, webViewLink: '' };
        }
        seq += 1;
        const file: FakeFile = {
          id: `file_${seq}`,
          name: p.name || '',
          size: p.data.byteLength,
          modifiedTime: new Date(now).toISOString(),
          appProperties: p.appProperties,
          content: new TextDecoder().decode(p.data),
        };
        files.push(file);
        return { id: file.id, name: file.name, webViewLink: '' };
      },
    ),
    deleteFile: vi.fn(async (id: string) => {
      const i = files.findIndex((f) => f.id === id);
      if (i >= 0) files.splice(i, 1);
    }),
    downloadFile: vi.fn(async (id: string) => {
      const file = files.find((f) => f.id === id)!;
      return new TextEncoder().encode(file.content).buffer as ArrayBuffer;
    }),
  };
  return client;
}

let now = T0;

function workspace(id: string): Workspace {
  return { id, name: `Quỹ ${id}`, owner_uid: UID, member_roles: { [UID]: 'OWNER' } } as unknown as Workspace;
}

function emptyData(txCount: number) {
  return {
    subGroups: [],
    members: [],
    funds: [],
    fundPermissions: [],
    accounts: [],
    cycles: [],
    transactions: Array.from({ length: txCount }, (_, i) => ({ id: `tx_${i}`, server_seq: i })),
    recurringRules: [],
    contributionRequests: [],
    unmatchedIncoming: [],
    settlementItems: [],
    overdueDebts: [],
    syncQuarantine: [],
    auditLogs: [],
    exportBundles: [],
  } as never;
}

describe('data backup service', () => {
  let drive: ReturnType<typeof fakeDrive>;
  let txCount: number;
  let workspaceCount: number;

  const source = async (): Promise<SystemFullJsonParams> => ({
    account: { uid: UID, email: 'lan@gmail.com', display_name: 'Lan', preferred_lang: 'vi' },
    items: Array.from({ length: workspaceCount }, (_, i) => ({ workspace: workspace(`ws${i}`), data: emptyData(txCount) })),
  });

  beforeEach(async () => {
    vi.stubEnv('VITE_GOOGLE_DRIVE_CLIENT_ID', 'client-id');
    indexedDB.deleteDatabase('cairn_receipt_backup_v1');
    resetReceiptQueueDbForTests();
    resetReceiptBackupForTests();
    resetDataBackupForTests();
    localStorage.clear();
    now = T0;
    txCount = 3;
    workspaceCount = 2;
    drive = fakeDrive();
    configureDataBackupForTests({
      createClient: () => drive as unknown as DriveClient,
      now: () => now,
      isOnline: () => true,
      isNative: () => false,
    });
    localStorage.setItem(
      `cairn_drive_backup_v1:${UID}`,
      JSON.stringify({ email: 'lan@gmail.com', connected_at: 'x', folders: {} }),
    );
    await initReceiptBackup(UID);
    initDataBackup(UID);
  });

  afterEach(() => {
    setAccessTokenForTests(null);
    vi.unstubAllEnvs();
  });

  async function turnOn() {
    setAccessTokenForTests('tok', 365 * DAY);
    setDataBackupSource(source);
    return setDataBackupEnabledFromTap(true);
  }

  it('backs up right away when turned on, into the FundHub backup folder', async () => {
    expect(await turnOn()).toBe('uploaded');
    expect(drive.uploadResumable).toHaveBeenCalledTimes(1);
    const call = drive.uploadResumable.mock.calls[0][0] as unknown as { parentId: string; name: string };
    expect(call.parentId).toBe('folder_backup');
    expect(call.name).toBe('FundHub-sao-luu-2026-12-09.json');
    expect((drive.ensureFolderPath.mock.calls as unknown[][])[0][0]).toEqual(['FundHub', 'Sao lưu dữ liệu']);

    const content = JSON.parse(drive.files[0].content);
    expect(content.schema).toBe('fundhub.system.backup.v1');
    expect(content.workspaces).toHaveLength(2);
    const state = getDataBackupState();
    expect(state.lastSuccessAt).toBe(T0);
    expect(state.lastSummary).toEqual({ workspaces: 2, transactions: 6 });
  });

  it('does nothing on open before a day has passed', async () => {
    await turnOn();
    now = T0 + 5 * 60 * 60 * 1000;
    txCount = 9;
    expect(await maybeAutoBackup()).toBe('skipped');
    expect(drive.uploadResumable).toHaveBeenCalledTimes(1);
  });

  it('backs up on its own the next day while Drive permission is live', async () => {
    await turnOn();
    now = T0 + DAY;
    txCount = 4;
    expect(await maybeAutoBackup()).toBe('uploaded');
    expect(drive.files).toHaveLength(2);
  });

  it('asks for one tap when permission expired, then backs up from the tap', async () => {
    await turnOn();
    now = T0 + 2 * DAY;
    txCount = 4;
    setAccessTokenForTests(null);
    expect(await maybeAutoBackup()).toBe('needsTap');
    expect(getDataBackupState().needsTap).toBe(true);
    expect(drive.uploadResumable).toHaveBeenCalledTimes(1);

    setAccessTokenForTests('tok2', 365 * DAY);
    expect(await backupNowFromTap()).toBe('uploaded');
    expect(getDataBackupState().needsTap).toBe(false);
  });

  it('does not upload when nothing changed, and does not nag', async () => {
    await turnOn();
    now = T0 + DAY;
    setAccessTokenForTests(null);
    expect(await maybeAutoBackup()).toBe('unchanged');
    expect(getDataBackupState().needsTap).toBe(false);
    expect(getDataBackupState().lastCheckedAt).toBe(T0 + DAY);
    expect(drive.uploadResumable).toHaveBeenCalledTimes(1);
  });

  it('replaces the same day backup instead of adding a file', async () => {
    await turnOn();
    txCount = 5;
    now = T0 + 60_000;
    expect(await backupNowFromTap()).toBe('uploaded');
    expect(drive.files).toHaveLength(1);
    expect(drive.uploadResumable).toHaveBeenCalledTimes(2);
    expect((drive.uploadResumable.mock.calls[1][0] as { fileId?: string }).fileId).toBe('file_1');
    expect(JSON.parse(drive.files[0].content).summary.total_transactions).toBe(10);
  });

  it('removes old backups only after the new one is saved', async () => {
    await turnOn();
    for (let day = 1; day <= 10; day += 1) {
      now = T0 + day * DAY;
      txCount += 1;
      await maybeAutoBackup();
    }
    const dates = drive.files.map((f) => f.appProperties.fundhub_date).sort();
    // All in December: the 7 newest days stay, and December's monthly copy is already one of them.
    expect(dates).toHaveLength(7);
    expect(dates[dates.length - 1]).toBe(localDateKey(T0 + 10 * DAY));
  });

  it('waits an hour before retrying a failed automatic backup', async () => {
    await turnOn();
    now = T0 + DAY;
    txCount = 4;
    drive.uploadResumable.mockRejectedValueOnce(new DriveApiError('server', 503, 'backendError'));
    expect(await maybeAutoBackup()).toBe('failed');
    now += 10 * 60 * 1000;
    expect(await maybeAutoBackup()).toBe('skipped');
    now += 60 * 60 * 1000;
    expect(await maybeAutoBackup()).toBe('uploaded');
  });

  it('backs up again when a different Google account is connected, even with unchanged data', async () => {
    await turnOn();
    localStorage.setItem(
      `cairn_drive_backup_v1:${UID}`,
      JSON.stringify({ email: 'other@gmail.com', connected_at: 'y', folders: {} }),
    );
    await initReceiptBackup(UID);
    expect(getDataBackupState().lastSuccessAt).toBe(0);
    now = T0 + 60_000;
    expect(await backupNowFromTap()).toBe('uploaded');
    expect(getDataBackupState().lastSuccessAt).toBe(T0 + 60_000);
  });

  it('keeps the reminder when Google permission is declined', async () => {
    await turnOn();
    setAccessTokenForTests(null);
    const win = window as unknown as { google?: unknown };
    win.google = {
      accounts: {
        oauth2: {
          initTokenClient: (config: { error_callback?: (e: { type: string }) => void }) => ({
            requestAccessToken: () => config.error_callback?.({ type: 'popup_closed' }),
          }),
          revoke: () => undefined,
        },
      },
    };
    try {
      expect(await backupNowFromTap()).toBe('needsTap');
      expect(getDataBackupState().needsTap).toBe(true);
    } finally {
      delete win.google;
    }
  });

  it('only offers backups made by this FundHub account', async () => {
    await turnOn();
    drive.files.push({
      id: 'other_file',
      name: 'FundHub-sao-luu-2026-12-08.json',
      size: 10,
      modifiedTime: new Date(T0 - DAY).toISOString(),
      appProperties: { fundhub_kind: 'data_backup', fundhub_uid: 'uid_other', fundhub_date: '2026-12-08' },
      content: drive.files[0].content,
    });
    const list = await listDriveBackupsFromTap();
    expect(list.map((i) => i.id)).toEqual(['file_1']);
    await expect(downloadDriveBackup('other_file')).rejects.toBeInstanceOf(UnreadableBackupError);
  });

  it('does not mark the new Google account as backed up by an upload to the old one', async () => {
    await turnOn();
    now = T0 + DAY;
    txCount = 4;
    drive.uploadResumable.mockImplementationOnce(async () => {
      localStorage.setItem(
        `cairn_drive_backup_v1:${UID}`,
        JSON.stringify({ email: 'other@gmail.com', connected_at: 'y', folders: {} }),
      );
      await initReceiptBackup(UID);
      return { id: 'file_x', name: 'x', webViewLink: '' };
    });
    await maybeAutoBackup();
    expect(getDataBackupState().lastSuccessAt).toBe(0);
  });

  it('reports an empty account instead of uploading', async () => {
    workspaceCount = 0;
    expect(await turnOn()).toBe('empty');
    expect(getDataBackupState().error).toBe('empty');
    expect(drive.uploadResumable).not.toHaveBeenCalled();
  });

  it('shows a full-Drive error and keeps the reminder', async () => {
    drive.uploadResumable.mockRejectedValueOnce(new DriveApiError('quota', 403, 'storageQuotaExceeded'));
    expect(await turnOn()).toBe('failed');
    expect(getDataBackupState().error).toBe('quota');
    expect(getDataBackupState().lastSuccessAt).toBe(0);
  });

  it('does not run on the Android app', async () => {
    configureDataBackupForTests({
      createClient: () => drive as unknown as DriveClient,
      now: () => now,
      isOnline: () => true,
      isNative: () => true,
    });
    initDataBackup(UID);
    setDataBackupSource(source);
    expect(getDataBackupState().supported).toBe(false);
    expect(await maybeAutoBackup()).toBe('skipped');
  });

  it('shows the last backup and the reminder on screen', async () => {
    await turnOn();
    render(React.createElement(DataBackupSection, { lang: 'vi' }));
    expect(screen.getByRole('switch', { name: 'Tự động sao lưu dữ liệu' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/Sao lưu lần cuối: .* · 2 quỹ · 6 giao dịch/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Khôi phục từ Drive' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Mở thư mục trên Drive' }).getAttribute('href')).toBe(
      'https://drive.google.com/drive/folders/folder_backup',
    );

    render(React.createElement(DataBackupBanner, { lang: 'vi' }));
    expect(screen.queryByTestId('data-backup-banner')).toBeNull();
    now = T0 + 2 * DAY;
    txCount = 4;
    setAccessTokenForTests(null);
    await act(async () => {
      await maybeAutoBackup();
    });
    expect(screen.getByTestId('data-backup-banner').textContent).toContain('chưa sao lưu');
    cleanup();
  });

  it('lists backups for restore and refuses files that are not FundHub backups', async () => {
    await turnOn();
    const list = await listDriveBackupsFromTap();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ date: '2026-12-09', workspaces: 2, transactions: 6 });

    const data = await downloadDriveBackup(list[0].id);
    expect(data.schema).toBe('fundhub.system.backup.v1');

    drive.files[0].content = '{"hello":1}';
    await expect(downloadDriveBackup(list[0].id)).rejects.toBeInstanceOf(UnreadableBackupError);
    drive.files[0].content = 'not json';
    await expect(downloadDriveBackup(list[0].id)).rejects.toBeInstanceOf(UnreadableBackupError);
  });
});

describe('Drive client additions', () => {
  it('lists by appProperties, replaces content through a resumable session, and treats a missing file as deleted', async () => {
    const calls: Array<{ url: string; method: string; range?: string }> = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, method: init?.method || 'GET', range: headers['Content-Range'] });
      if (init?.method === 'DELETE') return new Response(null, { status: url.endsWith('gone') ? 404 : 204 });
      if (url.includes('/files?q=')) {
        return new Response(
          JSON.stringify({ files: [{ id: 'f1', name: 'a.json', size: '10', modifiedTime: 't', appProperties: { fundhub_kind: 'data_backup' } }] }),
          { status: 200 },
        );
      }
      if (url.includes('uploadType=resumable')) {
        return new Response(null, { status: 200, headers: { Location: 'https://upload.example/session' } });
      }
      return new Response(JSON.stringify({ id: 'f1', name: 'a.json', webViewLink: '' }), { status: 200 });
    };
    const client = new DriveClient('tok', fetchImpl);

    const list = await client.listFilesByAppProperties({ fundhub_kind: 'data_backup' });
    expect(list[0]).toMatchObject({ id: 'f1', size: 10 });
    expect(decodeURIComponent(calls[0].url)).toContain("appProperties has { key='fundhub_kind' and value='data_backup' }");

    await client.uploadResumable({ fileId: 'f1', mimeType: 'application/json', data: new ArrayBuffer(2), appProperties: {} });
    expect(calls[1]).toMatchObject({ method: 'PATCH' });
    expect(calls[1].url).toContain('/upload/drive/v3/files/f1?uploadType=resumable');
    expect(calls[2]).toMatchObject({ method: 'PUT', url: 'https://upload.example/session', range: 'bytes 0-1/2' });

    await expect(client.deleteFile('ok')).resolves.toBeUndefined();
    await expect(client.deleteFile('gone')).resolves.toBeUndefined();
  });
});

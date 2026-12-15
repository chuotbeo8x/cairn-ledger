// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/firebase.ts', () => ({
  auth: { currentUser: null },
  db: {},
}));

import {
  buildReceiptFileName,
  buildReceiptFolderPath,
  guessReceiptMimeType,
  toAsciiSlug,
} from '../src/services/receiptBackup/receiptFileNaming.ts';
import {
  classifyDriveError,
  DriveApiError,
  DriveClient,
  escapeDriveQueryValue,
  type FetchLike,
} from '../src/services/receiptBackup/driveApi.ts';
import { setAccessTokenForTests } from '../src/services/receiptBackup/driveAuth.ts';
import {
  computeBackoffMs,
  configureReceiptBackupForTests,
  enqueueReceipt,
  getReceiptBackupState,
  getReceiptStatus,
  initReceiptBackup,
  MAX_UPLOAD_ATTEMPTS,
  processReceiptQueue,
  relinkQueuedReceipt,
  resetReceiptBackupForTests,
  retryFailedReceipts,
  type EnqueueReceiptParams,
} from '../src/services/receiptBackup/receiptBackupService.ts';
import {
  listQueuedReceipts,
  resetReceiptQueueDbForTests,
} from '../src/services/receiptBackup/receiptQueueDb.ts';
import type { ReceiptBackupRecord } from '../src/types/ledger.ts';

const UID = 'uid_lan';

describe('receipt file naming', () => {
  it('builds a FundHub / workspace / year / month-year folder path', () => {
    expect(buildReceiptFolderPath({ workspaceName: 'Quỹ lớp 12A/2026', occurredAt: '2026-12-09' })).toEqual([
      'FundHub',
      'Quỹ lớp 12A-2026',
      '2026',
      '12-2026',
    ]);
  });

  it('names e-invoices by number and tax code, and other receipts by an accent-free title', () => {
    const base = {
      workspaceName: 'Quỹ',
      transactionId: 'tx_abcdef123456',
      occurredAt: '2026-12-09T10:00:00Z',
      baseAmount: 1_250_000.4,
      title: 'Hóa đơn hải sản Đà Nẵng',
      taxCode: '',
      invoiceNumber: '',
      originalFileName: 'IMG_01.JPG',
    };
    expect(buildReceiptFileName(base)).toBe('2026-12-09_1250000_Hoa-don-hai-san-Da-Nang_123456.jpg');
    expect(
      buildReceiptFileName({ ...base, taxCode: '0101234567', invoiceNumber: '0001234', originalFileName: 'hd.xml' }),
    ).toBe('2026-12-09_1250000_HD-0001234_MST-0101234567_123456.xml');
    expect(buildReceiptFileName({ ...base, title: '!!!', originalFileName: 'noext' })).toBe(
      '2026-12-09_1250000_Hoa-don_123456',
    );
  });

  it('slugs Vietnamese text and guesses mime types', () => {
    expect(toAsciiSlug('Đường Trường Sơn')).toBe('Duong-Truong-Son');
    expect(guessReceiptMimeType('a.PDF')).toBe('application/pdf');
    expect(guessReceiptMimeType('a.bin')).toBe('application/octet-stream');
    expect(guessReceiptMimeType('a.pdf', 'image/png')).toBe('image/png');
  });
});

describe('Drive client', () => {
  it('classifies Drive errors', () => {
    expect(classifyDriveError(401, '')).toBe('auth');
    expect(classifyDriveError(403, 'storageQuotaExceeded')).toBe('quota');
    expect(classifyDriveError(403, 'userRateLimitExceeded')).toBe('rate');
    expect(classifyDriveError(429, '')).toBe('rate');
    expect(classifyDriveError(404, '')).toBe('notFound');
    expect(classifyDriveError(503, '')).toBe('server');
    expect(classifyDriveError(403, 'somethingElse')).toBe('forbidden');
  });

  it('escapes quotes in Drive queries', () => {
    expect(escapeDriveQueryValue("Quỹ 'A'\\B")).toBe("Quỹ \\'A\\'\\\\B");
  });

  it('reuses cached folders and creates the missing ones', async () => {
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push(`${init?.method || 'GET'} ${url.split('?')[0]}`);
      if (init?.method === 'POST') {
        return new Response(JSON.stringify({ id: `new_${calls.length}` }), { status: 200 });
      }
      return new Response(JSON.stringify({ files: [] }), { status: 200 });
    };
    const client = new DriveClient('tok', fetchImpl);
    const cache: Record<string, string> = { FundHub: 'root_fundhub' };
    const id = await client.ensureFolderPath(['FundHub', 'Quỹ'], cache);
    expect(id).toBe('new_2');
    expect(cache['FundHub/Quỹ']).toBe('new_2');
    expect(calls).toEqual([
      'GET https://www.googleapis.com/drive/v3/files',
      'POST https://www.googleapis.com/drive/v3/files',
    ]);
  });

  it('turns HTTP failures into typed errors', async () => {
    const client = new DriveClient('tok', async () =>
      new Response(JSON.stringify({ error: { errors: [{ reason: 'storageQuotaExceeded' }] } }), { status: 403 }),
    );
    await expect(client.findFolder('x', 'root')).rejects.toMatchObject({ kind: 'quota', status: 403 });
    const offline = new DriveClient('tok', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(offline.getAccount()).rejects.toMatchObject({ kind: 'network' });
  });
});

describe('backoff', () => {
  it('grows exponentially with jitter and caps at 64 seconds', () => {
    expect(computeBackoffMs(1, () => 0)).toBe(2000);
    expect(computeBackoffMs(3, () => 0.5)).toBe(8500);
    expect(computeBackoffMs(10, () => 0.99)).toBe(64_000);
  });
});

function baseFakeClient() {
  return {
    findReceipt: vi.fn(async () => null),
    ensureFolderPath: vi.fn(async (_parts: string[], cache: Record<string, string>) => {
      cache['FundHub'] = 'folder_root';
      return 'folder_month';
    }),
    uploadFile: vi.fn(async () => ({ id: 'file_1', name: 'up.pdf', webViewLink: 'https://drive.google.com/file/d/file_1/view' })),
    getAccount: vi.fn(async () => ({ email: 'lan@gmail.com', displayName: 'Lan' })),
    downloadFile: vi.fn(),
  };
}

type FakeClient = ReturnType<typeof baseFakeClient>;

function fakeClient(overrides: Partial<Record<keyof FakeClient, ReturnType<typeof vi.fn>>> = {}): FakeClient {
  return { ...baseFakeClient(), ...overrides } as FakeClient;
}

const asDrive = (c: ReturnType<typeof fakeClient>) => c as unknown as DriveClient;

function receiptParams(overrides: Partial<EnqueueReceiptParams> = {}): EnqueueReceiptParams {
  return {
    data: new TextEncoder().encode('%PDF-1.4 test').buffer as ArrayBuffer,
    fileName: 'hoa-don.pdf',
    mimeType: 'application/pdf',
    sha256: 'sha_abc',
    transactionId: 'tx_1',
    workspaceId: 'ws_1',
    workspaceName: 'Quỹ lớp',
    ownerUid: UID,
    uploaderName: 'Lan',
    occurredAt: '2026-12-09',
    baseAmount: 350_000,
    title: 'Hải sản',
    taxCode: '',
    invoiceNumber: '',
    ...overrides,
  };
}

async function settle() {
  await processReceiptQueue();
  await processReceiptQueue();
}

describe('receipt backup queue', () => {
  let client: ReturnType<typeof fakeClient>;
  let records: ReceiptBackupRecord[];
  let scheduled: number[];
  let online: boolean;

  beforeEach(async () => {
    indexedDB.deleteDatabase('cairn_receipt_backup_v1');
    resetReceiptQueueDbForTests();
    resetReceiptBackupForTests();
    localStorage.clear();
    client = fakeClient();
    records = [];
    scheduled = [];
    online = true;
    configureReceiptBackupForTests({
      createClient: () => asDrive(client),
      writeRecord: async (r) => {
        records.push(r);
      },
      now: () => 1_000_000,
      random: () => 0,
      schedule: (_fn, delay) => {
        scheduled.push(delay);
        return 0;
      },
      isOnline: () => online,
    });
  });

  afterEach(() => {
    setAccessTokenForTests(null);
  });

  async function connect() {
    localStorage.setItem(
      `cairn_drive_backup_v1:${UID}`,
      JSON.stringify({ email: 'lan@gmail.com', connected_at: 'x', folders: {} }),
    );
    await initReceiptBackup(UID);
  }

  it('keeps the receipt on the device while Drive is not connected', async () => {
    await initReceiptBackup(UID);
    await enqueueReceipt(receiptParams());
    await settle();
    expect(client.uploadFile).not.toHaveBeenCalled();
    expect(getReceiptStatus(getReceiptBackupState(), 'tx_1').kind).toBe('not_backed_up');
  });

  it('uploads, records the Drive pointer, and empties the queue', async () => {
    await connect();
    setAccessTokenForTests('tok');
    await enqueueReceipt(receiptParams());
    await settle();

    expect(client.uploadFile).toHaveBeenCalledTimes(1);
    const upload = (client.uploadFile.mock.calls as unknown[][])[0][0] as { name: string; appProperties: Record<string, string> };
    expect(upload.name).toBe('2026-12-09_350000_Hai-san_tx-1.pdf');
    expect(upload.appProperties).toMatchObject({ fundhub_tx: 'tx_1', fundhub_sha: 'sha_abc' });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ id: 'tx_1', uploaded_by_uid: UID, drive_file_id: 'file_1' });
    expect(await listQueuedReceipts(UID)).toHaveLength(0);
    const stored = JSON.parse(localStorage.getItem(`cairn_drive_backup_v1:${UID}`) || '{}');
    expect(stored.folders.FundHub).toBe('folder_root');
  });

  it('does not upload twice when Drive already has the same file', async () => {
    client = fakeClient({
      findReceipt: vi.fn(async () => ({ id: 'file_old', name: 'old.pdf', webViewLink: 'https://drive.google.com/x' })),
    });
    await connect();
    setAccessTokenForTests('tok');
    await enqueueReceipt(receiptParams());
    await settle();
    expect(client.uploadFile).not.toHaveBeenCalled();
    expect(records[0].drive_file_id).toBe('file_old');
  });

  it('waits for a tap when permission expired', async () => {
    await connect();
    await enqueueReceipt(receiptParams());
    await settle();
    expect(getReceiptBackupState().needsAuth).toBe(true);
    expect(getReceiptStatus(getReceiptBackupState(), 'tx_1').kind).toBe('needs_permission');
  });

  it('waits for the network when offline', async () => {
    await connect();
    setAccessTokenForTests('tok');
    online = false;
    await enqueueReceipt(receiptParams());
    await settle();
    expect(client.uploadFile).not.toHaveBeenCalled();
    expect(getReceiptStatus(getReceiptBackupState(), 'tx_1').kind).toBe('waiting_network');
  });

  it('backs off on rate limits and gives up after the last attempt', async () => {
    client = fakeClient({
      uploadFile: vi.fn(async () => {
        throw new DriveApiError('rate', 429, 'rate');
      }),
    });
    await connect();
    setAccessTokenForTests('tok');
    await enqueueReceipt(receiptParams());
    await settle();
    let [item] = await listQueuedReceipts(UID);
    expect(item).toMatchObject({ status: 'pending', attempts: 1, last_error: 'rate' });
    expect(scheduled[0]).toBe(2000);

    // Fast-forward through the remaining attempts.
    for (let i = 1; i < MAX_UPLOAD_ATTEMPTS; i += 1) {
      [item] = await listQueuedReceipts(UID);
      configureReceiptBackupForTests({
        createClient: () => asDrive(client),
        writeRecord: async () => undefined,
        now: () => item.next_attempt_at,
        random: () => 0,
        schedule: () => 0,
        isOnline: () => true,
      });
      await settle();
    }
    [item] = await listQueuedReceipts(UID);
    expect(item).toMatchObject({ status: 'failed', attempts: MAX_UPLOAD_ATTEMPTS });
    expect(getReceiptStatus(getReceiptBackupState(), 'tx_1').kind).toBe('failed');
  });

  it('stops and reports a full Drive, then retries on demand', async () => {
    client = fakeClient({
      uploadFile: vi.fn(async () => {
        throw new DriveApiError('quota', 403, 'storageQuotaExceeded');
      }),
    });
    await connect();
    setAccessTokenForTests('tok');
    await enqueueReceipt(receiptParams());
    await settle();
    expect(getReceiptStatus(getReceiptBackupState(), 'tx_1').kind).toBe('drive_full');

    client.uploadFile.mockImplementation(async () => ({ id: 'file_2', name: 'f.pdf', webViewLink: 'https://drive.google.com/y' }));
    await retryFailedReceipts();
    await settle();
    expect(records.map((r) => r.drive_file_id)).toEqual(['file_2']);
  });

  it('asks for permission again on 401 and keeps the file', async () => {
    client = fakeClient({
      findReceipt: vi.fn(async () => {
        throw new DriveApiError('auth', 401, 'expired');
      }),
    });
    await connect();
    setAccessTokenForTests('tok');
    await enqueueReceipt(receiptParams());
    await settle();
    expect(getReceiptBackupState().needsAuth).toBe(true);
    expect(await listQueuedReceipts(UID)).toHaveLength(1);
  });

  it('holds receipts of offline transactions until they get a real id', async () => {
    await connect();
    setAccessTokenForTests('tok');
    await enqueueReceipt(receiptParams({ transactionId: 'off_1', awaitingTransaction: true }));
    await settle();
    expect(client.uploadFile).not.toHaveBeenCalled();

    await relinkQueuedReceipt('off_1', 'tx_real');
    await settle();
    expect(records[0]).toMatchObject({ transaction_id: 'tx_real' });
    expect(await listQueuedReceipts(UID)).toHaveLength(0);
  });

  it('preserves queued receipt when relinkQueuedReceipt is called with identical clientTxId and transactionId', async () => {
    await connect();
    setAccessTokenForTests('tok');
    await enqueueReceipt(receiptParams({ transactionId: 'off_same', awaitingTransaction: true }));
    await settle();
    expect(client.uploadFile).not.toHaveBeenCalled();

    await relinkQueuedReceipt('off_same', 'off_same');
    await settle();
    expect(client.uploadFile).toHaveBeenCalledTimes(1);
    expect(records[0]).toMatchObject({ transaction_id: 'off_same' });
    expect(await listQueuedReceipts(UID)).toHaveLength(0);
  });

  it('labels records uploaded by someone else', () => {
    const state = {
      ...getReceiptBackupState(),
      uid: UID,
      records: {
        tx_9: {
          id: 'tx_9',
          workspace_id: 'ws_1',
          transaction_id: 'tx_9',
          drive_file_id: 'f',
          drive_web_url: 'https://drive.google.com/f',
          file_name: 'f.pdf',
          uploaded_by_uid: 'uid_other',
          uploaded_by_name: 'Minh',
          uploaded_at: 'x',
        },
      },
    };
    expect(getReceiptStatus(state, 'tx_9').kind).toBe('backed_up_by_other');
    expect(getReceiptStatus(state, 'tx_none').kind).toBe('none');
  });
});

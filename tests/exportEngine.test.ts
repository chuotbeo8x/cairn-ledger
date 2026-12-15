// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  buildAuditZipBundle,
  buildLedgerWorkbook,
  buildSystemFullJsonExport,
  buildWorkspaceCsvExport,
  buildWorkspaceJsonExport,
  computeSha256Hex,
  parseStatementFile,
} from '../src/core/exportEngine.ts';
import { computeCycleMetrics, computeSettlementPlan } from '../src/core/ledgerMath.ts';
import {
  AuditLog,
  Cycle,
  Fund,
  LedgerTransaction,
  PaymentAccount,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../src/types/ledger.ts';

const NOW = '2026-12-01T00:00:00.000Z';

const baseWs: Workspace = {
  id: 'ws_1',
  name: 'Hội Cầu Lông',
  mode: 'GROUP',
  base_currency: 'VND',
  approval_required: false,
  default_settlement_mode: 'POOL_ONLY',
  default_rollover_mode: 'FULL_ROLLOVER',
  owner_uid: 'u_owner',
  member_uids: ['u_owner', 'u_mem'],
  member_roles: { u_owner: 'OWNER', u_mem: 'MEMBER' },
  join_token: 'secret_join_token_123',
  next_server_seq: 3,
  last_claimed_member_id: '',
  archived: false,
  created_at: NOW,
  updated_at: NOW,
};

const cycle: Cycle = {
  id: 'cyc_1',
  workspace_id: 'ws_1',
  name: 'Tháng 12/2026',
  code: 'CK-202612',
  status: 'OPEN',
  settlement_mode: 'POOL_ONLY',
  rollover_mode: 'FULL_ROLLOVER',
  public_token: 'pub_tok_123456',
  privacy_masked: false,
  opening_pool_balance: 0,
  source_cycle_id: '',
  start_date: '2026-12-01',
  end_date: '',
  closed_at: '',
  created_at: NOW,
};

const members: WorkspaceMember[] = [
  {
    id: 'm1',
    workspace_id: 'ws_1',
    user_id: 'u_owner',
    display_name: 'An',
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
    created_at: NOW,
  },
  {
    id: 'm2',
    workspace_id: 'ws_1',
    user_id: '',
    display_name: 'Bình',
    member_kind: 'VIRTUAL_INDIVIDUAL',
    base_role: 'MEMBER',
    default_weight: 1,
    sponsored_by_member_id: '',
    sub_group_id: '',
    claim_token: 'virtual_secret_claim_123',
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: '',
    payment_account_no: '',
    payment_account_name: '',
    created_at: NOW,
  },
];

const funds: Fund[] = [
  {
    id: 'f1',
    workspace_id: 'ws_1',
    name: 'Quỹ chính',
    code: 'MAIN',
    budget_cap: 0,
    sub_group_id: '',
    is_active: true,
    created_at: NOW,
  },
];

const accounts: PaymentAccount[] = [
  {
    id: 'a1',
    workspace_id: 'ws_1',
    name: 'VCB Chung',
    account_type: 'BANK',
    bank_bin: '970436',
    bank_name: 'Vietcombank',
    account_number: '123456',
    account_holder: 'NGUYEN AN',
    opening_balance: 0,
    currency: 'VND',
    created_at: NOW,
  },
];

const transactions: LedgerTransaction[] = [
  {
    id: 'tx_2',
    workspace_id: 'ws_1',
    cycle_id: 'cyc_1',
    server_seq: 2,
    tx_type: 'EXPENSE',
    status: 'APPROVED',
    title: '=CMD|calc!A0',
    notes: 'Sân "VIP", 2h',
    payer_member_id: SYSTEM_POOL_ID,
    fund_id: 'f1',
    to_fund_id: '',
    payment_account_id: 'a1',
    to_payment_account_id: '',
    original_amount: 200_000,
    original_currency: 'VND',
    exchange_rate: 1,
    base_amount: 200_000,
    split_mode: 'EQUAL',
    splits: [
      { member_id: 'm1', weight: 1, amount: 100_000 },
      { member_id: 'm2', weight: 1, amount: 100_000 },
    ],
    parent_transaction_id: '',
    transfer_tag: '',
    e_invoice_tax_code: '0101234567',
    e_invoice_number: 'INV-001',
    receipt_filename: 'bill.pdf',
    created_by_uid: 'u_owner',
    created_by_member_id: 'm1',
    approved_by_member_id: 'm1',
    occurred_at: '2026-12-02',
    created_at: NOW,
    updated_at: NOW,
  },
  {
    id: 'tx_1',
    workspace_id: 'ws_1',
    cycle_id: 'cyc_1',
    server_seq: 1,
    tx_type: 'CONTRIBUTION',
    status: 'APPROVED',
    title: 'Đóng quỹ đầu kỳ',
    notes: '',
    payer_member_id: 'm1',
    fund_id: 'f1',
    to_fund_id: '',
    payment_account_id: 'a1',
    to_payment_account_id: '',
    original_amount: 300_000,
    original_currency: 'VND',
    exchange_rate: 1,
    base_amount: 300_000,
    split_mode: 'NONE',
    splits: [],
    parent_transaction_id: '',
    transfer_tag: '',
    e_invoice_tax_code: '',
    e_invoice_number: '',
    receipt_filename: '',
    created_by_uid: 'u_owner',
    created_by_member_id: 'm1',
    approved_by_member_id: 'm1',
    occurred_at: '2026-12-01',
    created_at: NOW,
    updated_at: NOW,
  },
];

const auditLogs: AuditLog[] = [
  {
    id: 'log_1',
    workspace_id: 'ws_1',
    actor_uid: 'u_owner',
    actor_member_id: 'm1',
    actor_name: 'An',
    action: 'POST_EXPENSE',
    entity_type: 'TRANSACTION',
    entity_id: 'tx_2',
    old_summary: '',
    new_summary: '=SUM(A1:A2)',
    created_at: NOW,
  },
];

describe('exportEngine ZIP, SHA-256, JSON/CSV backups, and statement parsing', () => {
  it('computes real SHA-256 digests and detects 1-byte tampering', async () => {
    const emptyHash = await computeSha256Hex(new Uint8Array(0));
    expect(emptyHash).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');

    const helloBytes = new TextEncoder().encode('hello');
    const helloHash = await computeSha256Hex(helloBytes);
    expect(helloHash).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');

    const tampered = new Uint8Array(helloBytes);
    tampered[0] = tampered[0] ^ 0x01;
    expect(await computeSha256Hex(tampered)).not.toBe(helloHash);
  });

  it('builds verifiable Audit ZIP bundles containing workbook, sanitized audit_trail.csv, receipts, and manifest', async () => {
    const { default: JSZip } = await import('jszip');
    const metrics = computeCycleMetrics(cycle, members, transactions);
    const transfers = computeSettlementPlan({
      positions: metrics.member_positions,
      poolBalance: metrics.pool_balance,
      algorithm: 'POOL_SETTLEMENT',
      billingMode: 'SEPARATE',
    });

    const bundle = await buildAuditZipBundle({
      workspace: baseWs,
      cycle,
      members,
      funds,
      accounts,
      transactions,
      auditLogs,
      metrics,
      transfers,
      lang: 'vi',
    });

    expect(bundle.filename).toMatch(/^AuditBundle_CK-202612_[a-f0-9]{8}\.zip$/);
    expect(bundle.txCount).toBe(2);
    expect(bundle.totalVolume).toBe(500_000);

    const zipBytes = new Uint8Array(await bundle.blob.arrayBuffer());
    expect(await computeSha256Hex(zipBytes)).toBe(bundle.sha256);

    const unzipped = await JSZip.loadAsync(zipBytes);
    const names = Object.keys(unzipped.files);
    expect(names.some((n) => n.endsWith('.xlsx'))).toBe(true);
    expect(names).toContain('audit_trail.csv');
    expect(names).toContain('MANIFEST_SHA256.txt');
    expect(names).toContain('receipts/0001_CONTRIBUTION_tx_1.txt');
    expect(names).toContain('receipts/0002_EXPENSE_tx_2.txt');

    const auditCsv = await unzipped.file('audit_trail.csv')!.async('string');
    expect(auditCsv.startsWith('\uFEFF')).toBe(true);
    expect(auditCsv).toContain("'=SUM(A1:A2)");

    const manifest = await unzipped.file('MANIFEST_SHA256.txt')!.async('string');
    expect(manifest).toContain('Invariant Check (SUM Net_i - PoolDelta): 0');
    expect(manifest).toContain('Workbook SHA-256:');
  }, 30_000);

  it('builds workspace & system JSON backups with proper secret redaction and CSV formula defense', async () => {
    const fullData = {
      subGroups: [],
      members,
      funds,
      fundPermissions: [],
      accounts,
      cycles: [cycle],
      transactions,
      recurringRules: [],
      contributionRequests: [],
      unmatchedIncoming: [],
      settlementItems: [],
      overdueDebts: [],
      syncQuarantine: [],
      auditLogs,
      exportBundles: [],
    };

    const stripped = buildWorkspaceJsonExport({ workspace: baseWs, data: fullData, stripSecrets: true });
    const strippedObj = JSON.parse(await stripped.blob.text()) as {
      schema: string;
      workspace: Workspace;
      data: { members: WorkspaceMember[]; transactions: LedgerTransaction[] };
    };
    expect(strippedObj.schema).toBe('fundhub.workspace.backup.v1');
    expect(strippedObj.workspace.join_token).toBe('');
    expect(strippedObj.data.members.every((m) => m.claim_token === '')).toBe(true);
    expect(strippedObj.data.transactions.map((t) => t.server_seq)).toEqual([1, 2]);
    expect(stripped.recordCount).toBe(8);

    const unstripped = buildWorkspaceJsonExport({ workspace: baseWs, data: fullData, stripSecrets: false });
    const unstrippedObj = JSON.parse(await unstripped.blob.text()) as typeof strippedObj;
    expect(unstrippedObj.workspace.join_token).toBe('secret_join_token_123');
    expect(unstrippedObj.data.members[1].claim_token).toBe('virtual_secret_claim_123');

    // System export: strips tokens only on workspaces where user is non-admin
    const memberOnlyWs: Workspace = {
      ...baseWs,
      id: 'ws_2',
      name: 'Quỹ khác',
      owner_uid: 'someone_else',
      member_roles: { u_mem: 'MEMBER' },
      archived: true,
    };
    const sysExport = buildSystemFullJsonExport({
      account: { uid: 'u_mem', email: 'm@example.com', display_name: 'Mem', preferred_lang: 'vi' },
      items: [
        { workspace: baseWs, data: fullData },
        { workspace: memberOnlyWs, data: fullData },
      ],
    });
    expect(sysExport.workspaceCount).toBe(2);
    const sysJson = JSON.parse(await sysExport.blob.text()) as {
      schema: string;
      summary: { active_workspaces: number; archived_workspaces: number };
      workspaces: Array<{ workspace: Workspace; data: { members: WorkspaceMember[] } }>;
    };
    expect(sysJson.schema).toBe('fundhub.system.backup.v1');
    expect(sysJson.summary.active_workspaces).toBe(1);
    expect(sysJson.summary.archived_workspaces).toBe(1);
    expect(sysJson.workspaces[0].workspace.join_token).toBe('');
    expect(sysJson.workspaces[1].data.members[1].claim_token).toBe('');

    const csvRes = buildWorkspaceCsvExport({
      workspace: baseWs,
      data: { cycles: [cycle], members, funds, accounts, transactions },
    });
    expect(csvRes.rowCount).toBe(2);
    const csvBytes = new Uint8Array(await csvRes.blob.arrayBuffer());
    expect(Array.from(csvBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const csvText = await csvRes.blob.text();
    expect(csvText).toContain('"\'=CMD|calc!A0"');
    expect(csvText).toContain('"Sân ""VIP"", 2h"');
    expect(csvText).toContain('An:100000 | Bình:100000');
  });

  it('parses RFC-4180 CSV and ExcelJS .xlsx bank statements while rejecting .xls and >10MB files', async () => {
    const csvPayload = '\uFEFFNgày,Số tiền,"Nội dung, ghi chú"\r\n01/12/2026,"250,000","CK202612 M1, dot 1"\r\n';
    const csvFile = new File([csvPayload], 'statement.csv', { type: 'text/csv' });
    const parsedCsv = await parseStatementFile(csvFile);
    expect(parsedCsv.headers).toEqual(['Ngày', 'Số tiền', 'Nội dung, ghi chú']);
    expect(parsedCsv.rows).toHaveLength(1);
    expect(parsedCsv.rows[0]['Nội dung, ghi chú']).toBe('CK202612 M1, dot 1');

    // Real XLSX via ExcelJS
    const { default: ExcelJS } = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('SaoKe');
    sheet.addRow(['MaGD', 'SoTien', 'NoiDung']);
    sheet.addRow(['FT001', 350000, 'CK202612 M2']);
    const buf = await wb.xlsx.writeBuffer();
    const xlsxFile = new File([buf], 'statement.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const parsedXlsx = await parseStatementFile(xlsxFile);
    expect(parsedXlsx.headers).toEqual(['MaGD', 'SoTien', 'NoiDung']);
    expect(parsedXlsx.rows).toHaveLength(1);
    expect(parsedXlsx.rows[0].MaGD).toBe('FT001');
    expect(parsedXlsx.rows[0].SoTien).toBe('350000');

    // Reject legacy .xls
    const legacyXls = new File(['dummy'], 'legacy.xls', { type: 'application/vnd.ms-excel' });
    await expect(parseStatementFile(legacyXls)).rejects.toThrow(/\.xls/);

    // Reject >10 MB
    const oversized = {
      name: 'huge.csv',
      size: 10 * 1024 * 1024 + 1,
      type: 'text/csv',
    } as unknown as File;
    await expect(parseStatementFile(oversized)).rejects.toThrow(/10 MB/);
  });

  it('labels ADVANCE refunds as ADVANCE_REFUND and invalid-split transactions as EXCLUDED in Sheet 2', async () => {
    const txs: LedgerTransaction[] = [
      {
        ...transactions[1],
        id: 'tx_adv',
        server_seq: 1,
        tx_type: 'ADVANCE',
        title: 'Tam ung di cho',
        payer_member_id: 'm1',
        original_amount: 200_000,
        base_amount: 200_000,
        split_mode: 'NONE',
        splits: [],
      },
      {
        ...transactions[1],
        id: 'tx_adv_refund',
        server_seq: 2,
        tx_type: 'REFUND',
        title: 'Hoan tam ung du',
        payer_member_id: 'm1',
        parent_transaction_id: 'tx_adv',
        original_amount: 50_000,
        base_amount: 50_000,
        split_mode: 'NONE',
        splits: [],
      },
      {
        ...transactions[1],
        id: 'tx_bad_split',
        server_seq: 3,
        tx_type: 'EXPENSE',
        title: 'Chi sai tong split',
        payer_member_id: SYSTEM_POOL_ID,
        original_amount: 100_000,
        base_amount: 100_000,
        split_mode: 'EXACT_AMOUNT',
        splits: [{ member_id: 'm1', weight: 1, amount: 500_000 }],
      },
    ];

    const metrics = computeCycleMetrics(cycle, members, txs);
    const transfers = computeSettlementPlan({
      positions: metrics.member_positions,
      poolBalance: metrics.pool_balance,
      algorithm: 'POOL_SETTLEMENT',
      billingMode: 'SEPARATE',
      members,
    });
    const { blob } = await buildLedgerWorkbook({
      workspace: baseWs,
      cycle,
      members,
      funds,
      accounts,
      transactions: txs,
      metrics,
      transfers,
      lang: 'vi',
    });

    const { default: ExcelJS } = await import('exceljs');
    const loadedWb = new ExcelJS.Workbook();
    await loadedWb.xlsx.load(await blob.arrayBuffer());
    const sheet2 = loadedWb.getWorksheet('2_SoCaiGiaoDich');
    expect(sheet2).toBeDefined();
    expect(sheet2!.getRow(2).getCell('N').value).toBe('ADVANCE');
    expect(sheet2!.getRow(3).getCell('N').value).toBe('ADVANCE_REFUND');
    expect(sheet2!.getRow(4).getCell('N').value).toBe('EXCLUDED');
  });
});

// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/firebase.ts', () => ({
  auth: { currentUser: null },
  db: {},
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
  handleFirestoreError: (err: unknown) => {
    throw err instanceof Error ? err : new Error(String(err));
  },
}));

import {
  clearClientErrorTelemetry,
  getRecentClientErrors,
  reportClientError,
} from '../src/core/errorTelemetry.ts';
import {
  parseVietnameseEInvoiceXml,
  sanitizeSpreadsheetText,
} from '../src/core/exportEngine.ts';
import {
  computeNextRunDate,
  getEffectiveWorkspaceRole,
} from '../src/core/ledgerMath.ts';
import {
  buildEInvoiceLockKey,
  validateTransactionSplitSum,
} from '../src/services/ledgerService.ts';
import { Workspace, WorkspaceMember } from '../src/types/ledger.ts';

describe('Wave 2 P1 regressions', () => {
  it('LOG-09: computeNextRunDate preserves February & clamps month lengths without UTC day drift', () => {
    expect(computeNextRunDate('2026-01-31', 'MONTHLY', 5)).toBe('2026-02-05');
    expect(computeNextRunDate('2026-01-31', 'MONTHLY', 31)).toBe('2026-02-28');
    expect(computeNextRunDate('2024-01-31', 'MONTHLY', 31)).toBe('2024-02-29');
    expect(computeNextRunDate('2026-01-31', 'QUARTERLY', 31)).toBe('2026-04-30');
    expect(computeNextRunDate('2026-02-28', 'WEEKLY', 1)).toBe('2026-03-07');
  });

  it('SEC-10: sanitizeSpreadsheetText blocks whitespace & newline formula prefixes', () => {
    expect(sanitizeSpreadsheetText(' =CMD()')).toBe("' =CMD()");
    expect(sanitizeSpreadsheetText('\n=1+1')).toBe("'\n=1+1");
    expect(sanitizeSpreadsheetText('  +SUM(A1:A2)')).toBe("'  +SUM(A1:A2)");
    expect(sanitizeSpreadsheetText('Chi tiền ăn trưa')).toBe('Chi tiền ăn trưa');
  });

  it('SEC-09: parseVietnameseEInvoiceXml rejects DOCTYPE and ENTITY declarations', () => {
    expect(() =>
      parseVietnameseEInvoiceXml('<!DOCTYPE foo [ <!ENTITY xxe "bar"> ]><HDon></HDon>'),
    ).toThrow(/DOCTYPE hoặc ENTITY/);
  });

  it('SEC-11: reportClientError masks /p/:token routes and #m= claim tokens and clears cleanly', () => {
    clearClientErrorTelemetry();
    window.history.pushState({}, '', '/p/pubSecret123456');
    const rec = reportClientError(
      'Runtime',
      new Error('Failed loading https://app.example/p/pubSecret123456#m=claimSecret12345 for test@example.com'),
    );
    expect(rec.route).toBe('/p/[token]');
    expect(rec.message).not.toContain('pubSecret123456');
    expect(rec.message).not.toContain('claimSecret12345');
    expect(rec.message).not.toContain('test@example.com');
    expect(getRecentClientErrors()).toHaveLength(1);

    clearClientErrorTelemetry();
    expect(getRecentClientErrors()).toHaveLength(0);
    window.history.pushState({}, '', '/');
  });

  it('BIZ-03: getEffectiveWorkspaceRole prioritizes workspace.owner_uid and member_roles over stale base_role', () => {
    const ws: Workspace = {
      id: 'ws_1',
      name: 'Team',
      mode: 'GROUP',
      base_currency: 'VND',
      approval_required: true,
      default_settlement_mode: 'POOL_ONLY',
      default_rollover_mode: 'FULL_ROLLOVER',
      owner_uid: 'u_owner',
      member_uids: ['u_owner', 'u_claimed'],
      member_roles: { u_owner: 'OWNER', u_claimed: 'MEMBER' },
      next_server_seq: 1,
      last_claimed_member_id: '',
      archived: false,
      created_at: '',
      updated_at: '',
    };
    const claimedMember: WorkspaceMember = {
      id: 'm_claimed',
      workspace_id: 'ws_1',
      user_id: 'u_claimed',
      display_name: 'Claimed',
      member_kind: 'REAL',
      base_role: 'ADMIN',
      default_weight: 1,
      sponsored_by_member_id: '',
      sub_group_id: '',
      claim_token: '',
      status: 'ACTIVE',
      merged_into_member_id: '',
      payment_bank_bin: '',
      payment_account_no: '',
      payment_account_name: '',
      created_at: '',
    };
    expect(getEffectiveWorkspaceRole(ws, claimedMember)).toBe('MEMBER');
  });

  it('LOG-08, SEC-04 & SEC-05: validateTransactionSplitSum rejects >50 splits & negative items, and buildEInvoiceLockKey rejects punctuation-only inputs', () => {
    const over50 = Array.from({ length: 51 }, (_, i) => ({
      member_id: `m_${i}`,
      weight: 1,
      amount: 1000,
    }));
    expect(() => validateTransactionSplitSum(51_000, over50, 'EXACT_AMOUNT')).toThrow(/50 thành viên/);

    expect(() =>
      validateTransactionSplitSum(
        1000,
        [
          { member_id: 'm1', weight: 1, amount: 1500 },
          { member_id: 'm2', weight: 1, amount: -500 },
        ],
        'EXACT_AMOUNT',
      ),
    ).toThrow(/không được âm/);

    expect(buildEInvoiceLockKey('---', '---')).toBe('');
    expect(buildEInvoiceLockKey('0312345678', '0000123')).toBe('0312345678_0000123');
  });
});

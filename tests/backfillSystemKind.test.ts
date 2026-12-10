import { describe, expect, it } from 'vitest';
import { planBackfill } from '../scripts/backfillSystemKind.mjs';

describe('backfillSystemKind script (dry-run planning only)', () => {
  const parent = { tx_type: 'CONTRIBUTION' };
  const byId = new Map([['tx_p', parent]]);
  const legacy = (o: Record<string, unknown>) => ({
    tx_type: 'TRANSFER',
    transfer_tag: '',
    title: '',
    notes: '',
    parent_transaction_id: '',
    payer_member_id: 'm1',
    ...o,
  });

  it('fills both fields for old documents, using the same inference as the app', () => {
    expect(planBackfill(legacy({ transfer_tag: 'CARRY_OVER_OUT', title: 'Chi quyết toán từ Quỹ ➔ An' }), byId)).toEqual({
      system_kind: 'SETTLEMENT_PAYOUT',
      parent_tx_type: '',
    });
    expect(planBackfill(legacy({ tx_type: 'REFUND', parent_transaction_id: 'tx_p' }), byId)).toEqual({
      system_kind: '',
      parent_tx_type: 'CONTRIBUTION',
    });
  });

  it('keeps the legacy note path for refunds whose parent is gone, and skips documents already done', () => {
    expect(
      planBackfill(legacy({ tx_type: 'REFUND', parent_transaction_id: 'tx_gone', notes: '[PARENT_TYPE:ADVANCE]' }), byId),
    ).toEqual({ system_kind: '' });
    expect(planBackfill(legacy({ system_kind: 'ROLLOVER_IN', parent_tx_type: '' }), byId)).toBeNull();
  });
});

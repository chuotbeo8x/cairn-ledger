import { describe, expect, it } from 'vitest';
import {
  coerceExpensePayer,
  getEffectiveSettlementMode,
  getExpenseSourcePolicy,
  getRecurringExpensePayerId,
  getSettlementModeOptions,
  p2pPoolDeficit,
} from '../src/core/expenseSource.ts';
import { translations } from '../src/i18n/translations.ts';
import { SYSTEM_POOL_ID } from '../src/types/ledger.ts';

const ME = 'mem_me';

describe('getEffectiveSettlementMode', () => {
  it('only GROUP funds use the cycle mode', () => {
    expect(getEffectiveSettlementMode({ mode: 'GROUP', default_settlement_mode: 'HYBRID' }, { settlement_mode: 'P2P_ONLY' })).toBe('P2P_ONLY');
    expect(getEffectiveSettlementMode({ mode: 'GROUP', default_settlement_mode: 'HYBRID' }, undefined)).toBe('HYBRID');
    expect(getEffectiveSettlementMode({ mode: 'ORGANIZATION', default_settlement_mode: 'P2P_ONLY' }, { settlement_mode: 'P2P_ONLY' })).toBe('POOL_ONLY');
    expect(getEffectiveSettlementMode({ mode: 'PERSONAL', default_settlement_mode: 'HYBRID' }, { settlement_mode: 'HYBRID' })).toBe('POOL_ONLY');
  });
});

describe('getExpenseSourcePolicy', () => {
  it('POOL_ONLY: pool by default, members are reimbursed', () => {
    for (const poolBalance of [-100, 0, 500]) {
      const p = getExpenseSourcePolicy({ settlementMode: 'POOL_ONLY', poolBalance, recorderId: ME });
      expect(p).toEqual({ showPool: true, defaultPayerId: SYSTEM_POOL_ID, memberIsReimbursed: true });
    }
  });

  it('P2P_ONLY: recorder by default, pool only while it has money', () => {
    expect(getExpenseSourcePolicy({ settlementMode: 'P2P_ONLY', poolBalance: 0, recorderId: ME })).toEqual({
      showPool: false,
      defaultPayerId: ME,
      memberIsReimbursed: false,
    });
    expect(getExpenseSourcePolicy({ settlementMode: 'P2P_ONLY', poolBalance: -5, recorderId: ME }).showPool).toBe(false);
    const withMoney = getExpenseSourcePolicy({ settlementMode: 'P2P_ONLY', poolBalance: 200, recorderId: ME });
    expect(withMoney.showPool).toBe(true);
    expect(withMoney.defaultPayerId).toBe(ME);
  });

  it('P2P_ONLY keeps the pool when editing an old pool-paid expense', () => {
    const p = getExpenseSourcePolicy({ settlementMode: 'P2P_ONLY', poolBalance: 0, recorderId: ME, keepPayerId: SYSTEM_POOL_ID });
    expect(p.showPool).toBe(true);
    expect(coerceExpensePayer(SYSTEM_POOL_ID, p)).toBe(SYSTEM_POOL_ID);
  });

  it('P2P_ONLY falls back to the pool when nobody can be the recorder', () => {
    const p = getExpenseSourcePolicy({ settlementMode: 'P2P_ONLY', poolBalance: 0, recorderId: '' });
    expect(p.showPool).toBe(true);
    expect(p.defaultPayerId).toBe(SYSTEM_POOL_ID);
  });

  it('HYBRID: both shown, default follows the pool balance', () => {
    expect(getExpenseSourcePolicy({ settlementMode: 'HYBRID', poolBalance: 1, recorderId: ME })).toEqual({
      showPool: true,
      defaultPayerId: SYSTEM_POOL_ID,
      memberIsReimbursed: false,
    });
    expect(getExpenseSourcePolicy({ settlementMode: 'HYBRID', poolBalance: 0, recorderId: ME }).defaultPayerId).toBe(ME);
  });
});

describe('coerceExpensePayer', () => {
  const p2pEmpty = getExpenseSourcePolicy({ settlementMode: 'P2P_ONLY', poolBalance: 0, recorderId: ME });
  it('moves a hidden pool to the default and keeps members', () => {
    expect(coerceExpensePayer(SYSTEM_POOL_ID, p2pEmpty)).toBe(ME);
    expect(coerceExpensePayer('mem_other', p2pEmpty)).toBe('mem_other');
    expect(coerceExpensePayer('', p2pEmpty)).toBe(ME);
  });
});

describe('getRecurringExpensePayerId', () => {
  it('creator pays in P2P, pool pays otherwise', () => {
    expect(getRecurringExpensePayerId('P2P_ONLY', ME)).toBe(ME);
    expect(getRecurringExpensePayerId('HYBRID', ME)).toBe(SYSTEM_POOL_ID);
    expect(getRecurringExpensePayerId('POOL_ONLY', ME)).toBe(SYSTEM_POOL_ID);
    expect(getRecurringExpensePayerId('P2P_ONLY', '')).toBe(SYSTEM_POOL_ID);
  });
});

describe('p2pPoolDeficit', () => {
  it('only warns for a negative pool under P2P', () => {
    expect(p2pPoolDeficit('P2P_ONLY', -300)).toBe(300);
    expect(p2pPoolDeficit('P2P_ONLY', 0)).toBe(0);
    expect(p2pPoolDeficit('HYBRID', -300)).toBe(0);
  });
});

describe('getSettlementModeOptions', () => {
  it('uses the shared labels in both languages', () => {
    expect(getSettlementModeOptions(translations.vi.settlementModes).map((o) => o.label)).toEqual([
      'Qua Quỹ chung',
      'P2P giữa thành viên',
      'Kết hợp Quỹ & P2P',
    ]);
    expect(getSettlementModeOptions(translations.en.settlementModes, true)).toEqual([
      { value: 'POOL_ONLY', label: 'Via shared pool' },
    ]);
  });
});

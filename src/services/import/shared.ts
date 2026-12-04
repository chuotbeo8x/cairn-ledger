import { VIETNAM_BANKS } from "../../core/vietqr.ts";

export function nowIso(): string {
  return new Date().toISOString();
}

export function parseIso(val: unknown, fallback?: string): string {
  if (!val) return fallback || nowIso();
  if (typeof val === 'string') {
    if (val.length === 10 && val.includes('-')) {
      return `${val}T12:00:00.000Z`;
    }
    const d = new Date(val);
    return isNaN(d.getTime()) ? (fallback || nowIso()) : d.toISOString();
  }
  if (typeof val === 'object' && val !== null) {
    const obj = val as Record<string, unknown>;
    if (typeof obj.iso === 'string') return obj.iso;
    if (typeof obj.seconds === 'number') {
      return new Date(obj.seconds * 1000).toISOString();
    }
  }
  return fallback || nowIso();
}

export function findBankBinByName(bankName?: string): string {
  if (!bankName) return '';
  const clean = bankName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const match = VIETNAM_BANKS.find(
    (b) =>
      clean.includes(b.shortName.toLowerCase()) ||
      b.shortName.toLowerCase().includes(clean) ||
      clean.includes(b.name.toLowerCase().replace(/[^a-z0-9]/g, '')) ||
      b.name.toLowerCase().replace(/[^a-z0-9]/g, '').includes(clean),
  );
  return match ? match.bin : '';
}

export interface OldMemberSummary {
  id: string;
  name: string;
  role: string;
  email: string;
  isGuest: boolean;
}

export interface OldFundSummary {
  id: string;
  name: string;
  description: string;
  category: string;
  accountingMode: string;
  currency: string;
  initialBalance: number;
  currentBalance: number;
  memberCount: number;
  expenseCount: number;
  totalExpenseAmount: number;
  transactionCount: number;
  contributionCount: number;
  totalContributionAmount: number;
  settlementCount: number;
  dateRange: { min: string; max: string };
  members: OldMemberSummary[];
  rawFund: Record<string, unknown>;
}

export interface OldDatabaseInspection {
  totalFunds: number;
  funds: OldFundSummary[];
}

export interface ImportProgress {
  phase: 'PARSING' | 'PREPARING' | 'WORKSPACE' | 'MEMBERS' | 'CYCLES' | 'TRANSACTIONS' | 'SETTLEMENTS' | 'COMMITTING' | 'COMPLETED' | 'ERROR';
  message: string;
  percent: number;
  itemsProcessed: number;
  totalItems: number;
}

export interface ImportFundOptions {
  database: Record<string, unknown>;
  fundId: string;
  ownerUid?: string;
  ownerDisplayName?: string;
  selectedMemberIdForOwner?: string;
  targetWorkspaceName?: string;
  onProgress?: (progress: ImportProgress) => void;
}

export interface ImportFundResult {
  workspaceId: string;
  workspaceName: string;
  membersImported: number;
  cyclesImported: number;
  transactionsImported: number;
  totalExpenseAmount: number;
  totalContributionAmount: number;
  settlementsImported: number;
  contributionRequestsImported: number;
}

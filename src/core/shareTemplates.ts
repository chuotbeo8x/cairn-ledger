import { CycleStatus, Lang, PublicTransferSummary } from '../types/ledger.ts';
import { formatCurrency, getMemberAmountDue } from './ledgerMath.ts';

export interface ShareUnpaidContributionItem {
  title: string;
  remaining_amount: number;
  reference_code: string;
  carried_from_cycle_name?: string;
}

export interface ShareMemberItem {
  member_id: string;
  display_name: string;
  contributions_paid: number;
  p2p_paid: number;
  expense_shares: number;
  net_position: number;
  unpaid_contribution_due?: number;
  unpaid_contribution_items?: ShareUnpaidContributionItem[];
  reference_code: string;
  claim_token?: string;
  member_kind?: string;
}

export interface ShareBankInfo {
  bankName: string;
  accountNumber: string;
  accountHolder: string;
}

export function buildPublicShareUrl(params: {
  publicToken: string;
  claimToken?: string;
  memberId?: string;
}): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const base = `${origin}/p/${params.publicToken}`;
  if (params.claimToken) {
    return `${base}#m=${encodeURIComponent(params.claimToken)}`;
  }
  if (params.memberId) {
    return `${base}#u=${encodeURIComponent(params.memberId)}`;
  }
  return base;
}

export function formatCycleStatusFriendly(status: CycleStatus, lang: Lang): string {
  if (lang === 'vi') {
    if (status === 'OPEN') return 'Đang hoạt động';
    if (status === 'SETTLING') return 'Đang quyết toán';
    return 'Đã khóa sổ';
  }
  if (status === 'OPEN') return 'Active';
  if (status === 'SETTLING') return 'Settling';
  return 'Closed';
}

function fmtAmt(amount: number, currency: string, signed = false): string {
  return formatCurrency(amount, currency, signed, { bypassPrivacy: true });
}

function shortenCycleLabel(cycleName: string | undefined, lang: Lang): string {
  const trimmed = (cycleName || '').trim();
  if (!trimmed) return '';
  if (lang === 'vi') {
    if (trimmed.toLowerCase() === 'kỳ trước') return 'nợ kỳ trước';
    const noPrefix = trimmed.replace(/^(?:chu\s*kỳ|kỳ)\s+/i, '').trim();
    const monthMatch = /^tháng\s*0?(\d{1,2})(?:\/(\d{4}))?$/i.exec(noPrefix);
    if (monthMatch) {
      const month = monthMatch[1].padStart(2, '0');
      return monthMatch[2] ? `T${month}/${monthMatch[2]}` : `T${month}`;
    }
    return noPrefix;
  }
  if (/^(?:previous\s*cycle|prev\s*cycle)$/i.test(trimmed)) return 'prev cycle';
  return trimmed.replace(/^(?:chu\s*kỳ|kỳ|cycle)\s+/i, '').trim();
}

function cleanContributionTitle(title: string, hasCarriedCycle: boolean, lang: Lang): string {
  const raw = (title || '').trim() || (lang === 'vi' ? 'Đợt thu quỹ' : 'Contribution');
  if (!hasCarriedCycle) return raw;
  const stripped = raw.replace(/\s*\(\d{4}-\d{2}-\d{2}\)$/, '').trim();
  return stripped || raw;
}

function formatContributionItemLabel(
  item: ShareUnpaidContributionItem,
  lang: Lang,
): string {
  const shortCycle = shortenCycleLabel(item.carried_from_cycle_name, lang);
  const title = cleanContributionTitle(item.title, Boolean(shortCycle), lang);
  return shortCycle ? `${title} (${shortCycle})` : title;
}

interface GroupedUnpaidContribution {
  key: string;
  label: string;
  count: number;
  totalAmount: number;
}

function groupUnpaidItems(
  items: ShareUnpaidContributionItem[] | undefined,
  lang: Lang,
): GroupedUnpaidContribution[] {
  const valid = (items || []).filter((it) => it.remaining_amount > 0);
  const groups = new Map<string, { title: string; shortCycle: string; count: number; totalAmount: number }>();

  for (const it of valid) {
    const shortCycle = shortenCycleLabel(it.carried_from_cycle_name, lang);
    const title = cleanContributionTitle(it.title, Boolean(shortCycle), lang);
    const key = `${title.toLocaleLowerCase()}||${shortCycle.toLocaleLowerCase()}`;
    const existing = groups.get(key);
    if (existing) {
      existing.count += 1;
      existing.totalAmount += it.remaining_amount;
    } else {
      groups.set(key, {
        title,
        shortCycle,
        count: 1,
        totalAmount: it.remaining_amount,
      });
    }
  }

  return Array.from(groups.entries()).map(([key, g]) => {
    const countSuffix = g.count > 1 ? ` ×${g.count}` : '';
    const cycleSuffix = g.shortCycle ? ` (${g.shortCycle})` : '';
    return {
      key,
      label: `${g.title}${countSuffix}${cycleSuffix}`,
      count: g.count,
      totalAmount: g.totalAmount,
    };
  });
}

function buildReminderRoundStats(
  debtors: ShareMemberItem[],
  lang: Lang,
): Array<{ label: string; memberCount: number }> {
  const roundStats = new Map<string, { label: string; memberIds: Set<string> }>();
  for (const d of debtors) {
    for (const it of d.unpaid_contribution_items || []) {
      if (it.remaining_amount <= 0) continue;
      const shortCycle = shortenCycleLabel(it.carried_from_cycle_name, lang);
      const title = cleanContributionTitle(it.title, Boolean(shortCycle), lang);
      const key = `${title.toLocaleLowerCase()}||${shortCycle.toLocaleLowerCase()}`;
      const label = shortCycle ? `${title} (${shortCycle})` : title;
      const existing = roundStats.get(key);
      if (existing) {
        existing.memberIds.add(d.member_id);
      } else {
        roundStats.set(key, { label, memberIds: new Set([d.member_id]) });
      }
    }
  }
  return Array.from(roundStats.values()).map((entry) => ({
    label: entry.label,
    memberCount: entry.memberIds.size,
  }));
}

function appendDebtorReminderBody(params: {
  lines: string[];
  debtors: ShareMemberItem[];
  useSummaryLayout: boolean;
  currency: string;
  lang: Lang;
}): void {
  const { lines, debtors, useSummaryLayout, currency, lang } = params;
  const isVi = lang === 'vi';
  const refLabel = isVi ? 'ND' : 'Ref';
  const getDue = (m: ShareMemberItem) => getMemberAmountDue(m.net_position, m.unpaid_contribution_due);
  const validCount = (m: ShareMemberItem) =>
    (m.unpaid_contribution_items || []).filter((it) => it.remaining_amount > 0).length;

  if (useSummaryLayout) {
    const statList = buildReminderRoundStats(debtors, lang);
    if (statList.length > 0) {
      lines.push(isVi ? 'Các đợt chưa hoàn tất:' : 'Unpaid rounds:');
      for (const stat of statList.slice(0, 4)) {
        const unit = isVi ? 'người' : stat.memberCount === 1 ? 'member' : 'members';
        lines.push(`- ${stat.label} · ${stat.memberCount} ${unit}`);
      }
      if (statList.length > 4) {
        lines.push(
          isVi ? `- +${statList.length - 4} đợt khác` : `- +${statList.length - 4} more rounds`,
        );
      }
      lines.push('');
    }
    lines.push(isVi ? 'Chi tiết theo thành viên:' : 'By member:');
    debtors.forEach((d, idx) => {
      const count = validCount(d);
      const countLabel = isVi
        ? `${count} đợt`
        : `${count} ${count === 1 ? 'round' : 'rounds'}`;
      const suffix =
        count > 0
          ? `(${countLabel} · ${refLabel}: ${d.reference_code})`
          : `(${refLabel}: ${d.reference_code})`;
      lines.push(`${idx + 1}. ${d.display_name}: ${fmtAmt(getDue(d), currency)} ${suffix}`);
    });
    return;
  }

  let detailedIdx = 0;
  for (const d of debtors) {
    const grouped = groupUnpaidItems(d.unpaid_contribution_items, lang);
    if (grouped.length > 0) {
      detailedIdx += 1;
      lines.push(
        `${detailedIdx}. ${d.display_name} — ${fmtAmt(getDue(d), currency)} (${refLabel}: ${d.reference_code})`,
      );
      for (const g of grouped.slice(0, 3)) {
        lines.push(`   - ${g.label}: ${fmtAmt(g.totalAmount, currency)}`);
      }
      if (grouped.length > 3) {
        const rest = grouped.slice(3);
        const restCount = rest.reduce((s, r) => s + r.count, 0);
        const restAmount = rest.reduce((s, r) => s + r.totalAmount, 0);
        lines.push(
          isVi
            ? `   - +${restCount} đợt khác: ${fmtAmt(restAmount, currency)}`
            : `   - +${restCount} more: ${fmtAmt(restAmount, currency)}`,
        );
      }
    } else {
      lines.push(
        `• ${d.display_name}: ${fmtAmt(getDue(d), currency)} (${refLabel}: ${d.reference_code})`,
      );
    }
  }
}

export function buildGroupReportMessage(params: {
  workspaceName: string;
  cycleName: string;
  cycleCode: string;
  cycleStatus: CycleStatus;
  currency: string;
  poolBalance: number;
  totalContributions: number;
  totalExpenses: number;
  members: ShareMemberItem[];
  transfers: PublicTransferSummary[];
  bank?: ShareBankInfo;
  publicUrl: string;
  lang: Lang;
}): string {
  const {
    workspaceName,
    cycleName,
    cycleStatus,
    currency,
    poolBalance,
    totalContributions,
    totalExpenses,
    members,
    transfers,
    bank,
    publicUrl,
    lang,
  } = params;

  const getDue = (m: ShareMemberItem) => getMemberAmountDue(m.net_position, m.unpaid_contribution_due);
  const debtors = members
    .filter((m) => getDue(m) > 0)
    .sort((a, b) => getDue(b) - getDue(a));
  const creditors = members
    .filter((m) => m.net_position > 0 && getDue(m) === 0)
    .sort((a, b) => b.net_position - a.net_position);
  const settledCount = members.filter((m) => m.net_position === 0 && getDue(m) === 0).length;

  const lines: string[] = [];

  if (lang === 'vi') {
    lines.push(`BÁO CÁO QUỸ: ${workspaceName.toUpperCase()}`);
    lines.push(`Kỳ: ${cycleName} (${formatCycleStatusFriendly(cycleStatus, lang)})`);
    lines.push('────────────────────');
    lines.push(`• Tổng thu: ${fmtAmt(totalContributions, currency)}`);
    lines.push(`• Tổng chi: ${fmtAmt(totalExpenses, currency)}`);
    lines.push(`• Số dư quỹ chung: ${fmtAmt(poolBalance, currency)}`);

    if (debtors.length > 0) {
      lines.push('');
      lines.push(`Cần đóng thêm (${debtors.length} thành viên):`);
      for (const d of debtors.slice(0, 15)) {
        lines.push(`• ${d.display_name}: ${fmtAmt(getDue(d), currency)}`);
      }
      if (debtors.length > 15) {
        lines.push(`• ...và ${debtors.length - 15} thành viên khác`);
      }
    } else if (members.length > 0) {
      lines.push('');
      lines.push(`Tất cả ${members.length} thành viên đã đóng đủ quỹ kỳ này.`);
    }

    if (transfers.length > 0) {
      lines.push('');
      lines.push('Gợi ý chuyển khoản quyết toán:');
      for (const tr of transfers.slice(0, 10)) {
        lines.push(`• ${tr.from_name} → ${tr.to_name}: ${fmtAmt(tr.amount, currency)}`);
      }
    } else if (creditors.length > 0 && debtors.length > 0) {
      lines.push('');
      lines.push(`Thành viên có số dư dương (${creditors.length}):`);
      for (const c of creditors.slice(0, 8)) {
        lines.push(`• ${c.display_name}: ${fmtAmt(c.net_position, currency, true)}`);
      }
    }

    if (settledCount > 0 && debtors.length > 0) {
      lines.push(`(${settledCount} thành viên đã cân bằng)`);
    }

    if (bank && bank.accountNumber && cycleStatus !== 'CLOSED') {
      lines.push('');
      lines.push(`Thông tin nhận quỹ:`);
      lines.push(`• ${bank.bankName} · STK: ${bank.accountNumber}`);
      if (bank.accountHolder) lines.push(`• Chủ TK: ${bank.accountHolder}`);
    }

    if (publicUrl) {
      lines.push('');
      lines.push('Xem sao kê chi tiết & quét mã VietQR phần của mình tại:');
      lines.push(publicUrl);
    }
  } else {
    lines.push(`FUND SUMMARY: ${workspaceName.toUpperCase()}`);
    lines.push(`Cycle: ${cycleName} (${formatCycleStatusFriendly(cycleStatus, lang)})`);
    lines.push('────────────────────');
    lines.push(`• Total In: ${fmtAmt(totalContributions, currency)}`);
    lines.push(`• Total Out: ${fmtAmt(totalExpenses, currency)}`);
    lines.push(`• Pool Balance: ${fmtAmt(poolBalance, currency)}`);

    if (debtors.length > 0) {
      lines.push('');
      lines.push(`Outstanding (${debtors.length}):`);
      for (const d of debtors.slice(0, 15)) {
        lines.push(`• ${d.display_name}: ${fmtAmt(getDue(d), currency)}`);
      }
    } else if (members.length > 0) {
      lines.push('');
      lines.push(`All ${members.length} members are settled for this cycle.`);
    }

    if (transfers.length > 0) {
      lines.push('');
      lines.push('Settlement Transfers:');
      for (const tr of transfers.slice(0, 10)) {
        lines.push(`• ${tr.from_name} → ${tr.to_name}: ${fmtAmt(tr.amount, currency)}`);
      }
    }

    if (bank && bank.accountNumber && cycleStatus !== 'CLOSED') {
      lines.push('');
      lines.push(`Bank Account: ${bank.bankName} · ${bank.accountNumber}`);
      if (bank.accountHolder) lines.push(`Account Holder: ${bank.accountHolder}`);
    }

    if (publicUrl) {
      lines.push('');
      lines.push('View full breakdown & pay via VietQR:');
      lines.push(publicUrl);
    }
  }

  return lines.join('\n');
}

export function buildReminderMessage(params: {
  workspaceName: string;
  cycleName: string;
  cycleStatus: CycleStatus;
  currency: string;
  members: ShareMemberItem[];
  bank?: ShareBankInfo;
  publicUrl: string;
  lang: Lang;
}): string {
  const { workspaceName, cycleName, cycleStatus, currency, members, bank, publicUrl, lang } = params;
  const getDue = (m: ShareMemberItem) => getMemberAmountDue(m.net_position, m.unpaid_contribution_due);
  const debtors = members
    .filter((m) => getDue(m) > 0)
    .sort((a, b) => getDue(b) - getDue(a));
  const totalOutstanding = debtors.reduce((s, d) => s + getDue(d), 0);

  const validItemCount = (m: ShareMemberItem) =>
    (m.unpaid_contribution_items || []).filter((it) => it.remaining_amount > 0).length;
  const maxRoundsPerMember = debtors.reduce((max, d) => Math.max(max, validItemCount(d)), 0);
  const useSummaryLayout = debtors.length >= 4 && maxRoundsPerMember >= 3;
  const shortHeaderCycle = shortenCycleLabel(cycleName, lang) || cycleName;

  const lines: string[] = [];

  if (lang === 'vi') {
    lines.push(`NHẮC ĐÓNG QUỸ — ${workspaceName} (${shortHeaderCycle})`);
    if (debtors.length === 0) {
      lines.push('');
      lines.push('Cảm ơn cả nhà! Tất cả thành viên đã đóng đủ quỹ kỳ này.');
      if (publicUrl) {
        lines.push('');
        lines.push(`Xem chi tiết quỹ tại: ${publicUrl}`);
      }
      return lines.join('\n');
    }

    lines.push(
      `Còn ${debtors.length} thành viên cần hoàn tất · Tổng: ${fmtAmt(totalOutstanding, currency)}`,
    );
    lines.push('');
    appendDebtorReminderBody({ lines, debtors, useSummaryLayout, currency, lang });

    if (bank && bank.accountNumber && cycleStatus !== 'CLOSED') {
      lines.push('');
      lines.push(`TK nhận: ${bank.bankName} · ${bank.accountNumber}`);
      if (bank.accountHolder) lines.push(`Chủ TK: ${bank.accountHolder}`);
    }

    if (publicUrl) {
      lines.push('');
      lines.push('Bấm link bên dưới, chọn tên mình để lấy mã VietQR điền sẵn số tiền:');
      lines.push(publicUrl);
    }
  } else {
    lines.push(`PAYMENT REMINDER — ${workspaceName} (${shortHeaderCycle})`);
    if (debtors.length === 0) {
      lines.push('');
      lines.push('Everyone is settled for this cycle. Thank you!');
      if (publicUrl) {
        lines.push(publicUrl);
      }
      return lines.join('\n');
    }

    lines.push(
      `${debtors.length} member(s) remaining · Total: ${fmtAmt(totalOutstanding, currency)}`,
    );
    lines.push('');
    appendDebtorReminderBody({ lines, debtors, useSummaryLayout, currency, lang });

    if (bank && bank.accountNumber && cycleStatus !== 'CLOSED') {
      lines.push('');
      lines.push(`Bank: ${bank.bankName} · ${bank.accountNumber}`);
      if (bank.accountHolder) lines.push(`Holder: ${bank.accountHolder}`);
    }

    if (publicUrl) {
      lines.push('');
      lines.push('Open link and tap your name for pre-filled VietQR:');
      lines.push(publicUrl);
    }
  }

  return lines.join('\n');
}

export function buildPersonalMemberMessage(params: {
  workspaceName: string;
  cycleName: string;
  cycleStatus: CycleStatus;
  currency: string;
  member: ShareMemberItem;
  bank?: ShareBankInfo;
  personalUrl: string;
  lang: Lang;
}): string {
  const { workspaceName, cycleName, cycleStatus, currency, member, bank, personalUrl, lang } = params;
  const paidTotal = member.contributions_paid + member.p2p_paid;
  const amountDue = getMemberAmountDue(member.net_position, member.unpaid_contribution_due);
  const unpaidItems = (member.unpaid_contribution_items || []).filter((it) => it.remaining_amount > 0);
  const hasBankBlock = Boolean(amountDue > 0 && bank && bank.accountNumber && cycleStatus !== 'CLOSED');
  const isClaimable = Boolean(member.claim_token && member.member_kind && member.member_kind !== 'REAL');

  const lines: string[] = [];

  if (lang === 'vi') {
    lines.push(`Chào ${member.display_name}, gửi bạn tình hình quỹ "${workspaceName}" (${cycleName}):`);
    lines.push(`• Đã đóng / đã ứng: ${fmtAmt(paidTotal, currency)}`);
    lines.push(`• Phần chi tiêu của bạn: ${fmtAmt(member.expense_shares, currency)}`);

    if (amountDue > 0) {
      lines.push(
        member.net_position < 0
          ? `• Cần đóng thêm: ${fmtAmt(amountDue, currency)}`
          : `• Cần đóng (đợt thu quỹ): ${fmtAmt(amountDue, currency)}`,
      );
      for (const it of unpaidItems) {
        const showRef = Boolean(
          it.reference_code &&
            (unpaidItems.length >= 2 || !hasBankBlock || it.reference_code !== member.reference_code),
        );
        const refSuffix = showRef ? ` (ND: ${it.reference_code})` : '';
        lines.push(
          `  - ${formatContributionItemLabel(it, lang)}: ${fmtAmt(it.remaining_amount, currency)}${refSuffix}`,
        );
      }
    } else if (member.net_position > 0) {
      lines.push(`• Số dư đang có (được hoàn lại): ${fmtAmt(member.net_position, currency, true)}`);
    } else {
      lines.push('• Trạng thái: Đã cân bằng, không cần đóng thêm.');
    }

    if (hasBankBlock && bank) {
      lines.push('');
      lines.push(`Thông tin chuyển khoản:`);
      lines.push(`• ${bank.bankName} · STK: ${bank.accountNumber}`);
      if (bank.accountHolder) lines.push(`• Chủ TK: ${bank.accountHolder}`);
      lines.push(`• Nội dung CK: ${member.reference_code}`);
    }

    if (personalUrl) {
      lines.push('');
      lines.push(
        amountDue > 0
          ? 'Xem chi tiết & quét mã VietQR điền sẵn số tiền tại đây:'
          : 'Xem chi tiết sao kê quỹ tại đây:',
      );
      lines.push(personalUrl);

      if (isClaimable) {
        lines.push('(Bạn cũng có thể bấm "Nhận tài khoản" ngay trong trang để tự theo dõi quỹ trên điện thoại)');
      }
    }
  } else {
    lines.push(`Hi ${member.display_name}, here is your update for "${workspaceName}" (${cycleName}):`);
    lines.push(`• Paid / Contributed: ${fmtAmt(paidTotal, currency)}`);
    lines.push(`• Your Share: ${fmtAmt(member.expense_shares, currency)}`);

    if (amountDue > 0) {
      lines.push(
        member.net_position < 0
          ? `• Remaining Due: ${fmtAmt(amountDue, currency)}`
          : `• Contribution Due: ${fmtAmt(amountDue, currency)}`,
      );
      for (const it of unpaidItems) {
        const showRef = Boolean(
          it.reference_code &&
            (unpaidItems.length >= 2 || !hasBankBlock || it.reference_code !== member.reference_code),
        );
        const refSuffix = showRef ? ` (Ref: ${it.reference_code})` : '';
        lines.push(
          `  - ${formatContributionItemLabel(it, lang)}: ${fmtAmt(it.remaining_amount, currency)}${refSuffix}`,
        );
      }
    } else if (member.net_position > 0) {
      lines.push(`• Credit / Refundable: ${fmtAmt(member.net_position, currency, true)}`);
    } else {
      lines.push('• Status: Settled (0 due).');
    }

    if (hasBankBlock && bank) {
      lines.push('');
      lines.push(`Bank: ${bank.bankName} · ${bank.accountNumber}`);
      if (bank.accountHolder) lines.push(`Holder: ${bank.accountHolder}`);
      lines.push(`Transfer Note: ${member.reference_code}`);
    }

    if (personalUrl) {
      lines.push('');
      lines.push('Open your personal link for full details & pre-filled VietQR:');
      lines.push(personalUrl);
    }
  }

  return lines.join('\n');
}

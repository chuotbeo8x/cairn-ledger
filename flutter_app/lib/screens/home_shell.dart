import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:provider/provider.dart';

import '../core/ledger_math.dart';
import '../core/quick_parser.dart';
import '../models/ledger_models.dart';
import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';
import '../widgets/quick_join_qr_sheet.dart';
import '../widgets/transaction_composer_sheet.dart';
import 'collections_screen.dart';
import 'cycles_history_screen.dart';
import 'funds_accounts_screen.dart';
import 'governance_audit_screen.dart';
import 'ledger_screen.dart';
import 'members_settlement_screen.dart';
import 'overview_screen.dart';
import 'recurring_rules_screen.dart';
import 'settings_screen.dart';
import 'workspace_directory_screen.dart';

class HomeShell extends StatefulWidget {
  const HomeShell({super.key});

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _index = 0; // Active fund tabs: 0=Overview, 1=Ledger, 2=Members
  int _dirIndex = 0; // All Funds mode tabs: 0=Directory, 1=Settings
  final TextEditingController _quickCtrl = TextEditingController();
  bool _quickSubmitting = false;

  @override
  void dispose() {
    _quickCtrl.dispose();
    super.dispose();
  }

  Future<void> _showCreateWorkspaceDialog(BuildContext context) async {
    final ctrl = context.read<AppController>();
    final isVi = ctrl.lang == 'vi';
    final nameCtrl = TextEditingController();
    var mode = 'GROUP';

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlgState) => AlertDialog(
          title: Text(isVi ? 'Tạo không gian quỹ mới' : 'New Workspace'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: nameCtrl,
                decoration: InputDecoration(
                  labelText: isVi ? 'Tên quỹ / không gian' : 'Workspace Name',
                ),
              ),
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                initialValue: mode,
                decoration: InputDecoration(
                  labelText: isVi ? 'Mô hình quỹ' : 'Tier Mode',
                ),
                items: [
                  DropdownMenuItem(
                    value: 'PERSONAL',
                    child: Text(isVi ? 'Cá nhân' : 'Personal'),
                  ),
                  DropdownMenuItem(
                    value: 'GROUP',
                    child: Text(isVi ? 'Quỹ Nhóm' : 'Group Fund'),
                  ),
                  DropdownMenuItem(
                    value: 'ORGANIZATION',
                    child: Text(isVi ? 'Tổ chức' : 'Organization'),
                  ),
                ],
                onChanged: (v) => setDlgState(() => mode = v ?? 'GROUP'),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: Text(isVi ? 'Hủy' : 'Cancel'),
            ),
            FilledButton(
              onPressed: () async {
                final user = ctrl.user;
                if (user == null || nameCtrl.text.trim().isEmpty) return;
                final wsId = await ctrl.service.createWorkspace(
                  user: user,
                  name: nameCtrl.text.trim(),
                  mode: mode,
                );
                ctrl.selectWorkspace(wsId);
                if (ctx.mounted) Navigator.pop(ctx);
              },
              child: Text(isVi ? 'Tạo mới' : 'Create'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _submitQuickEntry(BuildContext context) async {
    final ctrl = context.read<AppController>();
    final ws = ctrl.activeWorkspace;
    final cycle = ctrl.activeCycle;
    final user = ctrl.user;
    final actor = ctrl.actorMember;
    if (ws == null || cycle == null || user == null || actor == null) return;
    if (cycle.status == 'CLOSED') {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(ctrl.lang == 'vi'
              ? 'Kỳ này đã khóa, không thể ghi thêm giao dịch.'
              : 'This cycle is closed.'),
        ),
      );
      return;
    }
    final draft = QuickTxParser.parse(_quickCtrl.text);
    if (draft == null) {
      showTransactionComposerSheet(context);
      return;
    }
    final fundId = ctrl.funds.isNotEmpty ? ctrl.funds.first.id : '';
    final accId = ctrl.accounts.isNotEmpty ? ctrl.accounts.first.id : '';
    if (fundId.isEmpty || accId.isEmpty) {
      showTransactionComposerSheet(context);
      return;
    }

    setState(() => _quickSubmitting = true);
    try {
      final activeMembers = ctrl.members.where((m) => m.status == 'ACTIVE').toList();
      final isExpense = draft.txType == 'EXPENSE';
      final splits = isExpense
          ? LedgerMath.calculateSplits(
              baseAmount: draft.amount,
              mode: 'EQUAL',
              payerMemberId: kSystemPoolId,
              beneficiaries: activeMembers
                  .map((m) => SplitBeneficiaryInput(
                        memberId: m.id,
                        weight: m.defaultWeight,
                      ))
                  .toList(),
            ).splits
          : const <TransactionSplit>[];

      await ctrl.service.recordTransaction(
        workspace: ws,
        cycle: cycle,
        user: user,
        actorMember: actor,
        txType: draft.txType,
        title: draft.title,
        notes: 'Ghi nhanh từ thanh nhập liệu',
        payerMemberId: isExpense ? kSystemPoolId : actor.id,
        fundId: fundId,
        paymentAccountId: accId,
        originalAmount: draft.amount,
        originalCurrency: ws.baseCurrency,
        exchangeRate: 1.0,
        baseAmount: draft.amount,
        splitMode: isExpense ? 'EQUAL' : 'NONE',
        splits: splits,
      );
      if (ctrl.hapticFeedback) HapticFeedback.mediumImpact();
      _quickCtrl.clear();
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              ctrl.lang == 'vi'
                  ? 'Đã ghi nhanh: ${draft.title} (${ctrl.fmtMoney(draft.amount)})'
                  : 'Recorded: ${draft.title} (${ctrl.fmtMoney(draft.amount)})',
            ),
          ),
        );
      }
    } catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString())),
        );
      }
    } finally {
      if (mounted) setState(() => _quickSubmitting = false);
    }
  }

  void _showModulesMenuSheet(BuildContext context) {
    final ctrl = context.read<AppController>();
    final isVi = ctrl.lang == 'vi';
    final hasWs = ctrl.activeWorkspace != null;

    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: FundHubColors.border,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ),
              const SizedBox(height: 14),
              Text(
                hasWs
                    ? (isVi ? 'Chức năng quỹ' : 'Fund Modules')
                    : (isVi ? 'Menu hệ thống' : 'System Menu'),
                style: const TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 10),
              if (hasWs) ...[
                _MenuTile(
                  icon: Icons.account_balance_wallet_outlined,
                  title: isVi ? 'Quỹ con & Tài khoản thanh toán' : 'Funds & Accounts',
                  onTap: () {
                    Navigator.pop(ctx);
                    Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => Scaffold(
                          appBar: AppBar(
                            title: Text(isVi ? 'Quỹ & Tài khoản' : 'Funds & Accounts'),
                          ),
                          body: const FundsAccountsScreen(),
                        ),
                      ),
                    );
                  },
                ),
                _MenuTile(
                  icon: Icons.history_toggle_off_rounded,
                  title: isVi ? 'Kỳ quỹ & Lịch sử chốt sổ' : 'Cycles & History',
                  onTap: () {
                    Navigator.pop(ctx);
                    Navigator.push(
                      context,
                      MaterialPageRoute(builder: (_) => const CyclesHistoryScreen()),
                    );
                  },
                ),
                _MenuTile(
                  icon: Icons.request_quote_outlined,
                  title: isVi ? 'Thu quỹ & Đợt đóng góp' : 'Collections',
                  onTap: () {
                    Navigator.pop(ctx);
                    Navigator.push(
                      context,
                      MaterialPageRoute(builder: (_) => const CollectionsScreen()),
                    );
                  },
                ),
                _MenuTile(
                  icon: Icons.repeat_rounded,
                  title: isVi ? 'Quy tắc thu/chi định kỳ' : 'Recurring Rules',
                  onTap: () {
                    Navigator.pop(ctx);
                    Navigator.push(
                      context,
                      MaterialPageRoute(builder: (_) => const RecurringRulesScreen()),
                    );
                  },
                ),
                _MenuTile(
                  icon: Icons.verified_user_outlined,
                  title: isVi ? 'Phê duyệt & Nhật ký kiểm toán' : 'Governance & Audit',
                  badge: ctrl.pendingApprovalCount > 0 ? '${ctrl.pendingApprovalCount}' : null,
                  onTap: () {
                    Navigator.pop(ctx);
                    Navigator.push(
                      context,
                      MaterialPageRoute(builder: (_) => const GovernanceAuditScreen()),
                    );
                  },
                ),
                _MenuTile(
                  icon: Icons.qr_code_2_rounded,
                  title: isVi ? 'QR mời tham gia quỹ' : 'Quick Join QR',
                  onTap: () {
                    Navigator.pop(ctx);
                    showQuickJoinQrSheet(context);
                  },
                ),
                const Divider(height: 16),
                _MenuTile(
                  icon: Icons.apps_rounded,
                  title: isVi ? 'Tất cả các quỹ' : 'All Workspaces',
                  onTap: () {
                    Navigator.pop(ctx);
                    setState(() => _dirIndex = 0);
                    ctrl.openAllWorkspaces();
                  },
                ),
              ],
              _MenuTile(
                icon: Icons.settings_outlined,
                title: isVi ? 'Cài đặt & Hồ sơ cá nhân' : 'Settings & Profile',
                onTap: () {
                  Navigator.pop(ctx);
                  Navigator.push(
                    context,
                    MaterialPageRoute(
                      builder: (_) => Scaffold(
                        appBar: AppBar(
                          title: Text(isVi ? 'Cài đặt' : 'Settings'),
                        ),
                        body: const SettingsScreen(),
                      ),
                    ),
                  );
                },
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final ctrl = context.watch<AppController>();
    final isVi = ctrl.lang == 'vi';
    final ws = ctrl.activeWorkspace;

    // Mode A: All Funds directory (no active workspace selected)
    if (ws == null) {
      return Scaffold(
        appBar: AppBar(
          titleSpacing: 14,
          title: Row(
            children: [
              SvgPicture.asset(
                'assets/images/logo_fundhub.svg',
                width: 28,
                height: 28,
              ),
              const SizedBox(width: 8),
              const Text(
                'FundHub',
                style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
              ),
            ],
          ),
          actions: [
            IconButton(
              onPressed: ctrl.togglePrivacyMode,
              tooltip: isVi ? 'Chế độ riêng tư' : 'Privacy Mode',
              icon: Icon(
                ctrl.privacyMode
                    ? Icons.visibility_off_rounded
                    : Icons.visibility_outlined,
                color: ctrl.privacyMode
                    ? FundHubColors.amber
                    : FundHubColors.inkSecondary,
              ),
            ),
            IconButton(
              onPressed: () => _showCreateWorkspaceDialog(context),
              tooltip: isVi ? 'Tạo quỹ mới' : 'New Workspace',
              icon: const Icon(Icons.add_business_outlined),
            ),
          ],
        ),
        body: _dirIndex == 0
            ? WorkspaceDirectoryScreen(
                onCreateWorkspace: () => _showCreateWorkspaceDialog(context),
              )
            : const SettingsScreen(),
        bottomNavigationBar: NavigationBar(
          selectedIndex: _dirIndex,
          onDestinationSelected: (i) => setState(() => _dirIndex = i),
          destinations: [
            NavigationDestination(
              icon: const Icon(Icons.apps_outlined),
              selectedIcon: const Icon(Icons.apps_rounded),
              label: isVi ? 'Tất cả quỹ' : 'All Funds',
            ),
            NavigationDestination(
              icon: const Icon(Icons.settings_outlined),
              selectedIcon: const Icon(Icons.settings_rounded),
              label: isVi ? 'Cài đặt' : 'Settings',
            ),
          ],
        ),
      );
    }

    // Mode B: Active Workspace
    final screens = [
      OverviewScreen(onNavigateLedger: () => setState(() => _index = 1)),
      const LedgerScreen(),
      const MembersSettlementScreen(),
    ];

    return Scaffold(
      appBar: AppBar(
        titleSpacing: 10,
        title: Row(
          children: [
            InkWell(
              onTap: () {
                setState(() => _dirIndex = 0);
                ctrl.openAllWorkspaces();
              },
              borderRadius: BorderRadius.circular(10),
              child: Padding(
                padding: const EdgeInsets.all(4),
                child: SvgPicture.asset(
                  'assets/images/logo_fundhub.svg',
                  width: 28,
                  height: 28,
                ),
              ),
            ),
            const SizedBox(width: 6),
            Expanded(
              child: DropdownButtonHideUnderline(
                child: DropdownButton<String>(
                  isExpanded: true,
                  value: ctrl.activeWorkspaceId,
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                    color: FundHubColors.inkPrimary,
                  ),
                  items: [
                    ...ctrl.workspaces.map(
                      (w) => DropdownMenuItem(
                        value: w.id,
                        child: Text(w.name, overflow: TextOverflow.ellipsis),
                      ),
                    ),
                    DropdownMenuItem(
                      value: '__ALL__',
                      child: Text(
                        isVi ? '← Tất cả các quỹ' : '← All Workspaces',
                        style: const TextStyle(color: FundHubColors.brand),
                      ),
                    ),
                  ],
                  onChanged: (id) {
                    if (id == '__ALL__') {
                      setState(() => _dirIndex = 0);
                      ctrl.openAllWorkspaces();
                    } else if (id != null) {
                      ctrl.selectWorkspace(id);
                    }
                  },
                ),
              ),
            ),
          ],
        ),
        actions: [
          IconButton(
            onPressed: ctrl.togglePrivacyMode,
            tooltip: isVi ? 'Chế độ riêng tư' : 'Privacy Mode',
            icon: Icon(
              ctrl.privacyMode
                  ? Icons.visibility_off_rounded
                  : Icons.visibility_outlined,
              color: ctrl.privacyMode
                  ? FundHubColors.amber
                  : FundHubColors.inkSecondary,
            ),
          ),
          IconButton(
            onPressed: () => showQuickJoinQrSheet(context),
            tooltip: isVi ? 'QR mời tham gia' : 'Invite QR',
            icon: const Icon(Icons.qr_code_2_rounded),
          ),
        ],
        bottom: ctrl.cycles.isNotEmpty
            ? PreferredSize(
                preferredSize: const Size.fromHeight(44),
                child: Container(
                  height: 44,
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                  alignment: Alignment.centerLeft,
                  child: ListView(
                    scrollDirection: Axis.horizontal,
                    children: [
                      ...ctrl.cycles.map((c) {
                        final active = c.id == ctrl.activeCycleId;
                        return Padding(
                          padding: const EdgeInsets.only(right: 8, bottom: 6),
                          child: ChoiceChip(
                            label: Text(
                              '${c.code}${c.status == 'CLOSED' ? ' 🔒' : ''}',
                              style: FundHubTheme.mono(
                                fontSize: 11,
                                color: active
                                    ? Colors.white
                                    : FundHubColors.inkPrimary,
                              ),
                            ),
                            selected: active,
                            selectedColor: FundHubColors.brand,
                            onSelected: (_) => ctrl.selectCycle(c.id),
                          ),
                        );
                      }),
                      Padding(
                        padding: const EdgeInsets.only(bottom: 6),
                        child: ActionChip(
                          label: Text(
                            isVi ? 'Lịch sử kỳ' : 'Cycles',
                            style: const TextStyle(fontSize: 11),
                          ),
                          avatar: const Icon(Icons.history_rounded, size: 14),
                          onPressed: () => Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) => const CyclesHistoryScreen(),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              )
            : null,
      ),
      body: Column(
        children: [
          Expanded(
            child: AnimatedSwitcher(
              duration: const Duration(milliseconds: 180),
              child: KeyedSubtree(
                key: ValueKey(_index),
                child: screens[_index],
              ),
            ),
          ),
          // Floating-feel Quick Entry Bar ("Gõ nhanh: 50k trà đá...")
          Container(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
            decoration: const BoxDecoration(
              color: Colors.white,
              border: Border(top: BorderSide(color: FundHubColors.border)),
            ),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _quickCtrl,
                    textInputAction: TextInputAction.send,
                    onSubmitted: (_) => _submitQuickEntry(context),
                    decoration: InputDecoration(
                      isDense: true,
                      contentPadding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 11,
                      ),
                      prefixIcon: const Icon(
                        Icons.auto_awesome_rounded,
                        size: 18,
                        color: FundHubColors.brand,
                      ),
                      hintText: isVi
                          ? 'Gõ nhanh: 50k trà đá, đóng 200k...'
                          : 'Quick: 50k coffee, 200k contribution...',
                      hintStyle: const TextStyle(fontSize: 13),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                IconButton.filled(
                  onPressed: _quickSubmitting
                      ? null
                      : () {
                          if (_quickCtrl.text.trim().isNotEmpty) {
                            _submitQuickEntry(context);
                          } else {
                            showTransactionComposerSheet(context);
                          }
                        },
                  style: IconButton.styleFrom(
                    backgroundColor: FundHubColors.brand,
                    foregroundColor: Colors.white,
                    minimumSize: const Size(44, 44),
                  ),
                  icon: _quickSubmitting
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: Colors.white,
                          ),
                        )
                      : Icon(
                          _quickCtrl.text.trim().isNotEmpty
                              ? Icons.send_rounded
                              : Icons.add_rounded,
                        ),
                ),
              ],
            ),
          ),
        ],
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _index,
        onDestinationSelected: (i) {
          if (i == 3) {
            _showModulesMenuSheet(context);
            return;
          }
          setState(() => _index = i);
        },
        destinations: [
          NavigationDestination(
            icon: const Icon(Icons.dashboard_outlined),
            selectedIcon: const Icon(Icons.dashboard_rounded),
            label: isVi ? 'Tổng quan' : 'Overview',
          ),
          NavigationDestination(
            icon: const Icon(Icons.menu_book_outlined),
            selectedIcon: const Icon(Icons.menu_book_rounded),
            label: isVi ? 'Sổ cái' : 'Ledger',
          ),
          NavigationDestination(
            icon: const Icon(Icons.groups_outlined),
            selectedIcon: const Icon(Icons.groups_rounded),
            label: isVi ? 'Thành viên' : 'Members',
          ),
          NavigationDestination(
            icon: Badge(
              isLabelVisible: ctrl.pendingApprovalCount > 0,
              label: Text('${ctrl.pendingApprovalCount}'),
              child: const Icon(Icons.menu_rounded),
            ),
            label: isVi ? 'Chức năng' : 'More',
          ),
        ],
      ),
    );
  }
}

class _MenuTile extends StatelessWidget {
  final IconData icon;
  final String title;
  final String? badge;
  final VoidCallback onTap;

  const _MenuTile({
    required this.icon,
    required this.title,
    this.badge,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return ListTile(
      contentPadding: const EdgeInsets.symmetric(horizontal: 6),
      leading: Container(
        width: 38,
        height: 38,
        decoration: BoxDecoration(
          color: FundHubColors.subtle,
          borderRadius: BorderRadius.circular(12),
        ),
        child: Icon(icon, color: FundHubColors.brand, size: 20),
      ),
      title: Text(
        title,
        style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
      ),
      trailing: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (badge != null)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
              decoration: BoxDecoration(
                color: FundHubColors.crimson,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Text(
                badge!,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          const SizedBox(width: 4),
          const Icon(Icons.chevron_right_rounded, color: FundHubColors.inkMuted),
        ],
      ),
      onTap: onTap,
    );
  }
}

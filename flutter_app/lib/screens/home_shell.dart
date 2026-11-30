import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:provider/provider.dart';

import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';
import '../widgets/transaction_composer_sheet.dart';
import 'funds_accounts_screen.dart';
import 'ledger_screen.dart';
import 'members_settlement_screen.dart';
import 'overview_screen.dart';
import 'settings_screen.dart';

class HomeShell extends StatefulWidget {
  const HomeShell({super.key});

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _index = 0;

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
                value: mode,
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

  @override
  Widget build(BuildContext context) {
    final ctrl = context.watch<AppController>();
    final isVi = ctrl.lang == 'vi';
    final screens = [
      OverviewScreen(onNavigateLedger: () => setState(() => _index = 1)),
      const LedgerScreen(),
      const FundsAccountsScreen(),
      const MembersSettlementScreen(),
      const SettingsScreen(),
    ];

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
            Expanded(
              child: ctrl.workspaces.isEmpty
                  ? const Text(
                      'FundHub',
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                      ),
                    )
                  : DropdownButtonHideUnderline(
                      child: DropdownButton<String>(
                        isExpanded: true,
                        value: ctrl.activeWorkspaceId,
                        style: const TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w700,
                          color: FundHubColors.inkPrimary,
                        ),
                        items: ctrl.workspaces
                            .map((w) => DropdownMenuItem(
                                  value: w.id,
                                  child: Text(
                                    w.name,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ))
                            .toList(),
                        onChanged: (id) {
                          if (id != null) ctrl.selectWorkspace(id);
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
            onPressed: () => _showCreateWorkspaceDialog(context),
            tooltip: isVi ? 'Tạo quỹ mới' : 'New Workspace',
            icon: const Icon(Icons.add_business_outlined),
          ),
        ],
        bottom: ctrl.cycles.length > 1
            ? PreferredSize(
                preferredSize: const Size.fromHeight(44),
                child: Container(
                  height: 44,
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  alignment: Alignment.centerLeft,
                  child: ListView(
                    scrollDirection: Axis.horizontal,
                    children: ctrl.cycles.map((c) {
                      final active = c.id == ctrl.activeCycleId;
                      return Padding(
                        padding: const EdgeInsets.only(right: 8, bottom: 6),
                        child: ChoiceChip(
                          label: Text(
                            c.code,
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
                    }).toList(),
                  ),
                ),
              )
            : null,
      ),
      body: AnimatedSwitcher(
        duration: const Duration(milliseconds: 180),
        child: KeyedSubtree(
          key: ValueKey(_index),
          child: screens[_index],
        ),
      ),
      floatingActionButton: ctrl.activeWorkspace != null
          ? FloatingActionButton(
              onPressed: () => showTransactionComposerSheet(context),
              backgroundColor: FundHubColors.brand,
              foregroundColor: Colors.white,
              elevation: 3,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(18),
              ),
              child: const Icon(Icons.add_rounded, size: 28),
            )
          : null,
      bottomNavigationBar: NavigationBar(
        selectedIndex: _index,
        onDestinationSelected: (i) => setState(() => _index = i),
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
            icon: const Icon(Icons.account_balance_wallet_outlined),
            selectedIcon: const Icon(Icons.account_balance_wallet_rounded),
            label: isVi ? 'Quỹ & TK' : 'Funds',
          ),
          NavigationDestination(
            icon: const Icon(Icons.groups_outlined),
            selectedIcon: const Icon(Icons.groups_rounded),
            label: isVi ? 'Thành viên' : 'Members',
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
}

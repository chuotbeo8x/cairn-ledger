import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models/ledger_models.dart';
import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';

class GovernanceAuditScreen extends StatelessWidget {
  const GovernanceAuditScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final ctrl = context.watch<AppController>();
    final isVi = ctrl.lang == 'vi';
    final pendingTxs = ctrl.transactions.where((t) => t.status == 'PENDING').toList();
    final logs = ctrl.auditLogs;

    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: Text(isVi ? 'Phê duyệt & Nhật ký' : 'Governance & Audit'),
          bottom: TabBar(
            tabs: [
              Tab(
                text: isVi
                    ? 'Chờ duyệt (${pendingTxs.length})'
                    : 'Approvals (${pendingTxs.length})',
              ),
              Tab(
                text: isVi ? 'Nhật ký (${logs.length})' : 'Audit Logs (${logs.length})',
              ),
            ],
          ),
        ),
        body: TabBarView(
          children: [
            // Tab 1: Pending Approvals
            pendingTxs.isEmpty
                ? Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.verified_user_outlined,
                            size: 46, color: FundHubColors.emerald),
                        const SizedBox(height: 10),
                        Text(
                          isVi ? 'Không có giao dịch nào chờ duyệt.' : 'No pending transactions.',
                          style: const TextStyle(color: FundHubColors.inkMuted),
                        ),
                      ],
                    ),
                  )
                : ListView.separated(
                    padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
                    itemCount: pendingTxs.length,
                    separatorBuilder: (_, __) => const SizedBox(height: 10),
                    itemBuilder: (ctx, i) {
                      final LedgerTransaction tx = pendingTxs[i];
                      final isOrgMulti = ctrl.activeWorkspace?.mode == 'ORGANIZATION' &&
                          (ctrl.activeWorkspace?.memberUids.length ?? 0) > 1;
                      final isSelfCreated = tx.createdByUid == ctrl.user?.uid;
                      final canReview = ctrl.isApprover && !(isOrgMulti && isSelfCreated);

                      return Container(
                        padding: const EdgeInsets.all(14),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(18),
                          border: Border.all(color: FundHubColors.border),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    '#${tx.serverSeq} ${tx.title}',
                                    style: const TextStyle(
                                      fontSize: 15,
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                ),
                                Text(
                                  ctrl.fmtMoney(tx.baseAmount),
                                  style: FundHubTheme.mono(
                                    fontSize: 14,
                                    fontWeight: FontWeight.w700,
                                    color: FundHubColors.amber,
                                  ),
                                ),
                              ],
                            ),
                            if (tx.notes.isNotEmpty) ...[
                              const SizedBox(height: 4),
                              Text(
                                tx.notes,
                                style: const TextStyle(
                                  fontSize: 12,
                                  color: FundHubColors.inkMuted,
                                ),
                              ),
                            ],
                            const SizedBox(height: 10),
                            if (!canReview && isOrgMulti && isSelfCreated)
                              Text(
                                isVi
                                    ? 'Chế độ Tổ chức: người tạo không được tự duyệt (Maker-Checker).'
                                    : 'Organization mode: creator cannot self-approve.',
                                style: const TextStyle(
                                  fontSize: 12,
                                  color: FundHubColors.amber,
                                ),
                              )
                            else if (canReview)
                              Row(
                                mainAxisAlignment: MainAxisAlignment.end,
                                children: [
                                  OutlinedButton(
                                    onPressed: () async {
                                      final user = ctrl.user;
                                      final actor = ctrl.actorMember;
                                      if (user == null || actor == null) return;
                                      await ctrl.service.reviewPendingTransaction(
                                        workspaceId: ctrl.activeWorkspaceId!,
                                        tx: tx,
                                        newStatus: 'REJECTED',
                                        user: user,
                                        actorMember: actor,
                                      );
                                    },
                                    child: Text(isVi ? 'Từ chối' : 'Reject'),
                                  ),
                                  const SizedBox(width: 8),
                                  FilledButton(
                                    onPressed: () async {
                                      final user = ctrl.user;
                                      final actor = ctrl.actorMember;
                                      if (user == null || actor == null) return;
                                      await ctrl.service.reviewPendingTransaction(
                                        workspaceId: ctrl.activeWorkspaceId!,
                                        tx: tx,
                                        newStatus: 'APPROVED',
                                        user: user,
                                        actorMember: actor,
                                      );
                                    },
                                    child: Text(isVi ? 'Phê duyệt' : 'Approve'),
                                  ),
                                ],
                              ),
                          ],
                        ),
                      );
                    },
                  ),

            // Tab 2: Immutable Audit Logs
            logs.isEmpty
                ? Center(
                    child: Text(
                      isVi ? 'Chưa có nhật ký kiểm toán.' : 'No audit logs yet.',
                      style: const TextStyle(color: FundHubColors.inkMuted),
                    ),
                  )
                : ListView.separated(
                    padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
                    itemCount: logs.length,
                    separatorBuilder: (_, __) => const SizedBox(height: 8),
                    itemBuilder: (ctx, i) {
                      final AuditLog log = logs[i];
                      return Container(
                        padding: const EdgeInsets.all(13),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(16),
                          border: Border.all(color: FundHubColors.border),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                      horizontal: 8, vertical: 2),
                                  decoration: BoxDecoration(
                                    color: FundHubColors.subtle,
                                    borderRadius: BorderRadius.circular(8),
                                  ),
                                  child: Text(
                                    log.action,
                                    style: FundHubTheme.mono(
                                      fontSize: 10,
                                      fontWeight: FontWeight.w700,
                                      color: FundHubColors.brand,
                                    ),
                                  ),
                                ),
                                const Spacer(),
                                Text(
                                  log.createdAt.length >= 16
                                      ? log.createdAt.substring(0, 16).replaceFirst('T', ' ')
                                      : log.createdAt,
                                  style: FundHubTheme.mono(
                                    fontSize: 11,
                                    color: FundHubColors.inkMuted,
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 6),
                            Text(
                              ctrl.fmtName(log.actorName),
                              style: const TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            if (log.newSummary.isNotEmpty) ...[
                              const SizedBox(height: 2),
                              Text(
                                log.newSummary,
                                style: const TextStyle(
                                  fontSize: 12,
                                  color: FundHubColors.inkSecondary,
                                ),
                              ),
                            ],
                          ],
                        ),
                      );
                    },
                  ),
          ],
        ),
      ),
    );
  }
}

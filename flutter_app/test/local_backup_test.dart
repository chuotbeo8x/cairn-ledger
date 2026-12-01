import 'package:flutter_test/flutter_test.dart';
import 'package:fundhub_flutter/core/demo_data.dart';
import 'package:fundhub_flutter/services/local_ledger_store.dart';

void main() {
  test('LocalLedgerStore parses and exports FundHub web backup JSON cleanly', () {
    final store = LocalLedgerStore();
    final ws = DemoSeedData.workspaces().first;
    final bundle = LocalWorkspaceBundle(
      workspace: ws,
      members: DemoSeedData.members(ws.id),
      funds: DemoSeedData.funds(ws.id),
      accounts: DemoSeedData.accounts(ws.id),
      cycles: DemoSeedData.cycles(ws.id),
      transactions: DemoSeedData.transactions(ws.id),
      contributionRequests: DemoSeedData.contributionRequests(ws.id),
      recurringRules: DemoSeedData.recurringRules(ws.id),
      auditLogs: DemoSeedData.auditLogs(ws.id),
    );

    final exported = store.exportFundHubBackupJson(bundle);
    final imported = store.parseFundHubBackupJson(exported);

    expect(imported.workspace.id, ws.id);
    expect(imported.workspace.name, ws.name);
    expect(imported.members.length, bundle.members.length);
    expect(imported.transactions.length, bundle.transactions.length);
    expect(imported.cycles.length, bundle.cycles.length);
  });
}

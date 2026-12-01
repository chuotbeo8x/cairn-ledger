import 'dart:convert';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/demo_data.dart';
import '../core/ledger_math.dart';
import '../models/ledger_models.dart';

/// Full local-first persistence store (JSON backed by SharedPreferences).
/// All CRUD operations work 100% offline with 0ms latency and survive app restarts.
/// Uses the exact same data models as Firestore so Cloud Sync can be connected later.
class LocalWorkspaceBundle {
  final Workspace workspace;
  final List<WorkspaceMember> members;
  final List<Fund> funds;
  final List<PaymentAccount> accounts;
  final List<Cycle> cycles;
  final List<LedgerTransaction> transactions;
  final List<ContributionRequest> contributionRequests;
  final List<RecurringRule> recurringRules;
  final List<AuditLog> auditLogs;

  const LocalWorkspaceBundle({
    required this.workspace,
    required this.members,
    required this.funds,
    required this.accounts,
    required this.cycles,
    required this.transactions,
    required this.contributionRequests,
    required this.recurringRules,
    required this.auditLogs,
  });

  Map<String, dynamic> toMap() => {
        'workspace': workspace.toMap(),
        'members': members.map((e) => e.toMap()).toList(),
        'funds': funds.map((e) => e.toMap()).toList(),
        'accounts': accounts.map((e) => e.toMap()).toList(),
        'cycles': cycles.map((e) => e.toMap()).toList(),
        'transactions': transactions.map((e) => e.toMap()).toList(),
        'contribution_requests':
            contributionRequests.map((e) => e.toMap()).toList(),
        'recurring_rules': recurringRules.map((e) => e.toMap()).toList(),
        'audit_logs': auditLogs.map((e) => e.toMap()).toList(),
      };

  factory LocalWorkspaceBundle.fromMap(Map<String, dynamic> map) {
    List<T> parseList<T>(String key, T Function(Map<String, dynamic>) fn) {
      final raw = (map[key] as List?) ?? const [];
      return raw
          .whereType<Map>()
          .map((e) => fn(Map<String, dynamic>.from(e)))
          .toList();
    }

    return LocalWorkspaceBundle(
      workspace: Workspace.fromMap(
        Map<String, dynamic>.from(map['workspace'] as Map),
      ),
      members: parseList('members', WorkspaceMember.fromMap),
      funds: parseList('funds', Fund.fromMap),
      accounts: parseList('accounts', PaymentAccount.fromMap),
      cycles: parseList('cycles', Cycle.fromMap),
      transactions: parseList('transactions', LedgerTransaction.fromMap),
      contributionRequests:
          parseList('contribution_requests', ContributionRequest.fromMap),
      recurringRules: parseList('recurring_rules', RecurringRule.fromMap),
      auditLogs: parseList('audit_logs', AuditLog.fromMap),
    );
  }
}

class LocalLedgerStore {
  static const String _dbKey = 'fh_local_db_v1';
  static const String _profileKey = 'fh_local_profile_v1';

  Future<UserProfile> loadProfile() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_profileKey);
    if (raw != null && raw.isNotEmpty) {
      try {
        return UserProfile.fromMap(
          Map<String, dynamic>.from(jsonDecode(raw) as Map),
        );
      } catch (_) {}
    }
    final seed = DemoSeedData.profile();
    await saveProfile(seed);
    return seed;
  }

  Future<void> saveProfile(UserProfile profile) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_profileKey, jsonEncode(profile.toMap()));
  }

  Future<Map<String, LocalWorkspaceBundle>> loadAll() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_dbKey);
    if (raw != null && raw.isNotEmpty) {
      try {
        final decoded = Map<String, dynamic>.from(jsonDecode(raw) as Map);
        final out = <String, LocalWorkspaceBundle>{};
        for (final entry in decoded.entries) {
          if (entry.value is Map) {
            out[entry.key] = LocalWorkspaceBundle.fromMap(
              Map<String, dynamic>.from(entry.value as Map),
            );
          }
        }
        if (out.isNotEmpty) return out;
      } catch (_) {}
    }
    final seeded = _buildInitialSeed();
    await saveAll(seeded);
    return seeded;
  }

  Future<void> saveAll(Map<String, LocalWorkspaceBundle> bundles) async {
    final prefs = await SharedPreferences.getInstance();
    final payload = {
      for (final entry in bundles.entries) entry.key: entry.value.toMap(),
    };
    await prefs.setString(_dbKey, jsonEncode(payload));
  }

  Future<Map<String, LocalWorkspaceBundle>> resetToSeed() async {
    final seeded = _buildInitialSeed();
    await saveAll(seeded);
    await saveProfile(DemoSeedData.profile());
    return seeded;
  }

  Map<String, LocalWorkspaceBundle> _buildInitialSeed() {
    final wsList = DemoSeedData.workspaces();
    final out = <String, LocalWorkspaceBundle>{};
    for (final ws in wsList) {
      out[ws.id] = LocalWorkspaceBundle(
        workspace: ws,
        members: DemoSeedData.members(ws.id),
        funds: DemoSeedData.funds(ws.id),
        accounts: DemoSeedData.accounts(ws.id),
        cycles: DemoSeedData.cycles(ws.id),
        transactions: ws.id == 'ws_demo_1'
            ? DemoSeedData.transactions(ws.id)
            : const [],
        contributionRequests: ws.id == 'ws_demo_1'
            ? DemoSeedData.contributionRequests(ws.id)
            : const [],
        recurringRules: ws.id == 'ws_demo_1'
            ? DemoSeedData.recurringRules(ws.id)
            : const [],
        auditLogs: ws.id == 'ws_demo_1'
            ? DemoSeedData.auditLogs(ws.id)
            : const [],
      );
    }
    return out;
  }

  LocalWorkspaceBundle createNewWorkspaceBundle({
    required UserProfile profile,
    required String name,
    required String mode,
    String baseCurrency = 'VND',
    bool approvalRequired = false,
  }) {
    final now = DateTime.now().toUtc().toIso8601String();
    final wsId = LedgerMath.generateId('ws');
    final ownerMemberId = LedgerMath.generateId('mem');
    final fundId = LedgerMath.generateId('fnd');
    final accId = LedgerMath.generateId('acc');
    final cycleId = LedgerMath.generateId('cyc');
    final dt = DateTime.now();

    final ws = Workspace(
      id: wsId,
      name: name.trim(),
      mode: mode,
      baseCurrency: baseCurrency,
      approvalRequired: approvalRequired,
      defaultSettlementMode: mode == 'ORGANIZATION' ? 'POOL_ONLY' : 'HYBRID',
      defaultRolloverMode: 'FULL_ROLLOVER',
      ownerUid: profile.uid,
      memberUids: [profile.uid],
      memberRoles: {profile.uid: 'OWNER'},
      nextServerSeq: 0,
      lastClaimedMemberId: '',
      joinToken: LedgerMath.generateToken(16),
      archived: false,
      createdAt: now,
      updatedAt: now,
    );

    final owner = WorkspaceMember(
      id: ownerMemberId,
      workspaceId: wsId,
      userId: profile.uid,
      displayName: profile.displayName,
      memberKind: 'REAL',
      baseRole: 'OWNER',
      defaultWeight: 1.0,
      sponsoredByMemberId: '',
      subGroupId: '',
      claimToken: '',
      status: 'ACTIVE',
      mergedIntoMemberId: '',
      paymentBankBin: profile.paymentBankBin,
      paymentAccountNo: profile.paymentAccountNo,
      paymentAccountName: profile.paymentAccountName,
      createdAt: now,
    );

    final fund = Fund(
      id: fundId,
      workspaceId: wsId,
      name: mode == 'PERSONAL' ? 'Quỹ Sinh Hoạt' : 'Quỹ Chung',
      code: 'MAIN',
      budgetCap: 0,
      subGroupId: '',
      isActive: true,
      createdAt: now,
    );

    final account = PaymentAccount(
      id: accId,
      workspaceId: wsId,
      name: 'Tiền mặt / Tài khoản chính',
      accountType: 'CASH',
      bankBin: profile.paymentBankBin,
      bankName: '',
      accountNumber: profile.paymentAccountNo,
      accountHolder: profile.paymentAccountName.isNotEmpty
          ? profile.paymentAccountName
          : profile.displayName,
      openingBalance: 0,
      currency: baseCurrency,
      createdAt: now,
    );

    final cycle = Cycle(
      id: cycleId,
      workspaceId: wsId,
      name: 'Kỳ tháng ${dt.month}/${dt.year}',
      code: 'T${dt.month}-${dt.year}',
      status: 'OPEN',
      settlementMode: ws.defaultSettlementMode,
      rolloverMode: ws.defaultRolloverMode,
      publicToken: LedgerMath.generateToken(16),
      privacyMasked: false,
      openingPoolBalance: 0,
      sourceCycleId: '',
      startDate: now.substring(0, 10),
      endDate: '',
      closedAt: '',
      createdAt: now,
    );

    return LocalWorkspaceBundle(
      workspace: ws,
      members: [owner],
      funds: [fund],
      accounts: [account],
      cycles: [cycle],
      transactions: const [],
      contributionRequests: const [],
      recurringRules: const [],
      auditLogs: [
        AuditLog(
          id: LedgerMath.generateId('aud'),
          workspaceId: wsId,
          actorUid: profile.uid,
          actorMemberId: ownerMemberId,
          actorName: profile.displayName,
          action: 'CREATE_WORKSPACE',
          entityType: 'WORKSPACE',
          entityId: wsId,
          oldSummary: '',
          newSummary: ws.name,
          createdAt: now,
        ),
      ],
    );
  }

  /// Parse a FundHub Web Backup JSON file (`{ schema, exported_at, workspace, data: { members, funds, ... } }`)
  /// into a LocalWorkspaceBundle.
  LocalWorkspaceBundle parseFundHubBackupJson(String rawJson) {
    final decoded = jsonDecode(rawJson);
    if (decoded is! Map) {
      throw const FormatException('File JSON không đúng định dạng FundHub Backup.');
    }
    final root = Map<String, dynamic>.from(decoded);
    final rawWs = root['workspace'];
    if (rawWs is! Map) {
      throw const FormatException('Thiếu trường "workspace" trong file Backup.');
    }
    final ws = Workspace.fromMap(Map<String, dynamic>.from(rawWs));
    if (ws.id.isEmpty || ws.name.isEmpty) {
      throw const FormatException('Thông tin quỹ trong file Backup không hợp lệ.');
    }
    final rawData = root['data'] is Map
        ? Map<String, dynamic>.from(root['data'] as Map)
        : root;

    List<T> parseList<T>(String key, T Function(Map<String, dynamic>) fn) {
      final raw = (rawData[key] as List?) ?? const [];
      return raw
          .whereType<Map>()
          .map((e) => fn(Map<String, dynamic>.from(e)))
          .toList();
    }

    return LocalWorkspaceBundle(
      workspace: ws,
      members: parseList('members', WorkspaceMember.fromMap),
      funds: parseList('funds', Fund.fromMap),
      accounts: parseList('payment_accounts', PaymentAccount.fromMap),
      cycles: parseList('cycles', Cycle.fromMap),
      transactions: parseList('transactions', LedgerTransaction.fromMap),
      contributionRequests:
          parseList('contribution_requests', ContributionRequest.fromMap),
      recurringRules: parseList('recurring_rules', RecurringRule.fromMap),
      auditLogs: parseList('audit_logs', AuditLog.fromMap),
    );
  }

  /// Export a LocalWorkspaceBundle back to the exact FundHub Web Backup JSON format.
  String exportFundHubBackupJson(LocalWorkspaceBundle bundle) {
    final now = DateTime.now().toUtc().toIso8601String();
    final payload = {
      'schema': 'fundhub_workspace_backup_v1',
      'exported_at': now,
      'workspace': bundle.workspace.toMap(),
      'summary': {
        'members': bundle.members.length,
        'funds': bundle.funds.length,
        'payment_accounts': bundle.accounts.length,
        'cycles': bundle.cycles.length,
        'transactions': bundle.transactions.length,
        'contribution_requests': bundle.contributionRequests.length,
        'recurring_rules': bundle.recurringRules.length,
        'audit_logs': bundle.auditLogs.length,
      },
      'data': {
        'members': bundle.members.map((e) => e.toMap()).toList(),
        'funds': bundle.funds.map((e) => e.toMap()).toList(),
        'payment_accounts': bundle.accounts.map((e) => e.toMap()).toList(),
        'cycles': bundle.cycles.map((e) => e.toMap()).toList(),
        'transactions': bundle.transactions.map((e) => e.toMap()).toList(),
        'contribution_requests':
            bundle.contributionRequests.map((e) => e.toMap()).toList(),
        'recurring_rules': bundle.recurringRules.map((e) => e.toMap()).toList(),
        'audit_logs': bundle.auditLogs.map((e) => e.toMap()).toList(),
      },
    };
    return const JsonEncoder.withIndent('  ').convert(payload);
  }
}

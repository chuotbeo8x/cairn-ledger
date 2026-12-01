import 'dart:async';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/ledger_math.dart';
import '../models/ledger_models.dart';
import '../services/firestore_ledger_service.dart';
import '../services/local_ledger_store.dart';

/// Unified AppController supporting:
/// 1. Local-first mode (default): 100% offline persistence on device via LocalLedgerStore, 0ms latency.
/// 2. Cloud sync mode (optional): Firebase Auth + Firestore real-time streams when user connects Firebase.
class AppController extends ChangeNotifier with WidgetsBindingObserver {
  final LocalLedgerStore localStore = LocalLedgerStore();
  FirestoreLedgerService? _cloudService;

  FirestoreLedgerService get service => _cloudService ??= FirestoreLedgerService();

  User? user;
  UserProfile? userProfile;
  bool authLoading = true;
  bool signingIn = false;

  /// True when operating on local on-device database (no sign-in required).
  bool localMode = true;
  bool get demoMode => localMode; // Backwards-compatible alias
  bool get isCloudConnected => !localMode && user != null;

  // Local DB cache (keyed by workspace id)
  Map<String, LocalWorkspaceBundle> _localDb = {};

  // Preferences & Privacy Mode
  String lang = 'vi'; // vi | en
  bool privacyMode = false;
  bool privacyMaskNames = false;
  bool privacyAutoHideOnBackground = true;
  bool hapticFeedback = true;
  bool rememberLastWorkspace = true;

  // Workspace state (null = All Funds directory)
  List<Workspace> workspaces = [];
  String? activeWorkspaceId;
  String? activeCycleId;
  bool _wsRestoreDone = false;

  List<WorkspaceMember> members = [];
  List<Fund> funds = [];
  List<PaymentAccount> accounts = [];
  List<Cycle> cycles = [];
  List<LedgerTransaction> transactions = [];
  List<ContributionRequest> contributionRequests = [];
  List<RecurringRule> recurringRules = [];
  List<AuditLog> auditLogs = [];

  StreamSubscription<User?>? _authSub;
  StreamSubscription<List<Workspace>>? _wsSub;
  final List<StreamSubscription<dynamic>> _wsDataSubs = [];

  AppController() {
    WidgetsBinding.instance.addObserver(this);
    _init();
  }

  Future<void> _init() async {
    final prefs = await SharedPreferences.getInstance();
    lang = prefs.getString('fh_lang') ?? 'vi';
    privacyMode = prefs.getBool('fh_privacy_mode') ?? false;
    privacyMaskNames = prefs.getBool('fh_privacy_names') ?? false;
    privacyAutoHideOnBackground =
        prefs.getBool('fh_privacy_autohide') ?? true;
    hapticFeedback = prefs.getBool('fh_haptics') ?? true;
    rememberLastWorkspace = prefs.getBool('fh_remember_last_ws') ?? true;

    // Boot immediately from local storage (0ms, works offline without Firebase)
    await _bootLocalMode();

    // Also listen for Firebase Auth if Firebase was initialized (optional cloud sync)
    try {
      _authSub = service.authStateChanges().listen((u) async {
        user = u;
        if (u != null) {
          localMode = false;
          try {
            userProfile = await service.upsertUserProfile(u, lang: lang);
          } catch (_) {}
          _wsRestoreDone = false;
          _subscribeCloudWorkspaces(u.uid);
          notifyListeners();
        }
      });
    } catch (_) {
      // Firebase not configured — stay smoothly in Local-First mode.
    }
  }

  Future<void> _bootLocalMode() async {
    localMode = true;
    userProfile = await localStore.loadProfile();
    _localDb = await localStore.loadAll();
    workspaces = _localDb.values.map((b) => b.workspace).toList()
      ..sort((a, b) => b.createdAt.compareTo(a.createdAt));

    final prefs = await SharedPreferences.getInstance();
    final last = rememberLastWorkspace ? prefs.getString('fh_last_ws_local') : '';
    if (last != null && last.isNotEmpty && _localDb.containsKey(last)) {
      _bindLocalWorkspace(last);
    } else if (last == null && workspaces.isNotEmpty) {
      _bindLocalWorkspace(workspaces.first.id);
    } else {
      activeWorkspaceId = null;
      _clearSubCollections();
    }
    authLoading = false;
    notifyListeners();
  }

  void enterDemoMode() {
    _bootLocalMode();
  }

  void _bindLocalWorkspace(String wsId) {
    final bundle = _localDb[wsId];
    if (bundle == null) return;
    activeWorkspaceId = wsId;
    members = List<WorkspaceMember>.from(bundle.members);
    funds = List<Fund>.from(bundle.funds);
    accounts = List<PaymentAccount>.from(bundle.accounts);
    cycles = List<Cycle>.from(bundle.cycles)
      ..sort((a, b) => b.createdAt.compareTo(a.createdAt));
    if (cycles.isNotEmpty &&
        (activeCycleId == null || !cycles.any((c) => c.id == activeCycleId))) {
      final open = cycles.where((c) => c.status == 'OPEN').toList();
      activeCycleId = open.isNotEmpty ? open.first.id : cycles.first.id;
    }
    transactions = List<LedgerTransaction>.from(bundle.transactions)
      ..sort((a, b) => b.serverSeq.compareTo(a.serverSeq));
    contributionRequests = List<ContributionRequest>.from(bundle.contributionRequests)
      ..sort((a, b) => b.createdAt.compareTo(a.createdAt));
    recurringRules = List<RecurringRule>.from(bundle.recurringRules)
      ..sort((a, b) => b.createdAt.compareTo(a.createdAt));
    auditLogs = List<AuditLog>.from(bundle.auditLogs)
      ..sort((a, b) => b.createdAt.compareTo(a.createdAt));
  }

  Future<void> _commitLocalBundle(LocalWorkspaceBundle updated) async {
    _localDb[updated.workspace.id] = updated;
    workspaces = _localDb.values.map((b) => b.workspace).toList()
      ..sort((a, b) => b.createdAt.compareTo(a.createdAt));
    if (activeWorkspaceId == updated.workspace.id) {
      _bindLocalWorkspace(updated.workspace.id);
    }
    notifyListeners();
    await localStore.saveAll(_localDb);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (privacyAutoHideOnBackground &&
        !privacyMode &&
        (state == AppLifecycleState.paused ||
            state == AppLifecycleState.inactive)) {
      privacyMode = true;
      _savePrefs();
      notifyListeners();
    }
  }

  Future<void> _savePrefs() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('fh_lang', lang);
    await prefs.setBool('fh_privacy_mode', privacyMode);
    await prefs.setBool('fh_privacy_names', privacyMaskNames);
    await prefs.setBool('fh_privacy_autohide', privacyAutoHideOnBackground);
    await prefs.setBool('fh_haptics', hapticFeedback);
    await prefs.setBool('fh_remember_last_ws', rememberLastWorkspace);
    if (!rememberLastWorkspace) {
      await prefs.remove('fh_last_ws_local');
      if (user != null) await prefs.remove('fh_last_ws_${user!.uid}');
    }
  }

  Future<void> _persistLastWorkspace(String? wsId) async {
    if (!rememberLastWorkspace) return;
    final prefs = await SharedPreferences.getInstance();
    final key = localMode ? 'fh_last_ws_local' : 'fh_last_ws_${user?.uid ?? 'local'}';
    await prefs.setString(key, wsId ?? '');
  }

  void _subscribeCloudWorkspaces(String uid) {
    _wsSub?.cancel();
    _wsSub = service.streamWorkspaces(uid).listen((list) async {
      workspaces = list;
      if (list.isEmpty) {
        activeWorkspaceId = null;
        _clearSubCollections();
        notifyListeners();
        return;
      }
      if (!_wsRestoreDone) {
        _wsRestoreDone = true;
        if (rememberLastWorkspace) {
          final prefs = await SharedPreferences.getInstance();
          final last = prefs.getString('fh_last_ws_$uid');
          if (last != null && last.isNotEmpty && list.any((w) => w.id == last)) {
            selectWorkspace(last, persist: false);
            return;
          }
          if (last == null) {
            selectWorkspace(list.first.id, persist: true);
            return;
          }
        }
        activeWorkspaceId = null;
        _clearSubCollections();
        notifyListeners();
        return;
      }
      if (activeWorkspaceId != null &&
          !list.any((w) => w.id == activeWorkspaceId)) {
        activeWorkspaceId = null;
        _clearSubCollections();
      }
      notifyListeners();
    });
  }

  void selectWorkspace(String wsId, {bool persist = true}) {
    if (activeWorkspaceId == wsId) return;
    activeCycleId = null;
    if (localMode) {
      _bindLocalWorkspace(wsId);
      if (persist) _persistLastWorkspace(wsId);
      notifyListeners();
      return;
    }

    activeWorkspaceId = wsId;
    _clearSubCollections();
    if (persist) _persistLastWorkspace(wsId);

    _wsDataSubs.addAll([
      service.streamMembers(wsId).listen((d) {
        members = d;
        notifyListeners();
      }),
      service.streamFunds(wsId).listen((d) {
        funds = d;
        notifyListeners();
      }),
      service.streamAccounts(wsId).listen((d) {
        accounts = d;
        notifyListeners();
      }),
      service.streamCycles(wsId).listen((d) {
        cycles = d;
        if (d.isNotEmpty &&
            (activeCycleId == null || !d.any((c) => c.id == activeCycleId))) {
          final open = d.where((c) => c.status == 'OPEN').toList();
          activeCycleId = open.isNotEmpty ? open.first.id : d.first.id;
        }
        notifyListeners();
      }),
      service.streamTransactions(wsId).listen((d) {
        transactions = d;
        notifyListeners();
      }),
      service.streamContributionRequests(wsId).listen((d) {
        contributionRequests = d;
        notifyListeners();
      }),
      service.streamRecurringRules(wsId).listen((d) {
        recurringRules = d;
        notifyListeners();
      }),
      service.streamAuditLogs(wsId).listen((d) {
        auditLogs = d;
        notifyListeners();
      }),
    ]);
    notifyListeners();
  }

  void openAllWorkspaces() {
    if (activeWorkspaceId == null) return;
    activeWorkspaceId = null;
    activeCycleId = null;
    if (!localMode) _clearSubCollections();
    _persistLastWorkspace('');
    notifyListeners();
  }

  void selectCycle(String cycleId) {
    activeCycleId = cycleId;
    notifyListeners();
  }

  void _clearSubCollections() {
    for (final s in _wsDataSubs) {
      s.cancel();
    }
    _wsDataSubs.clear();
    members = [];
    funds = [];
    accounts = [];
    cycles = [];
    transactions = [];
    contributionRequests = [];
    recurringRules = [];
    auditLogs = [];
  }

  // ==================== UNIFIED LOCAL/CLOUD WRITE ACTIONS ====================

  Future<String> createWorkspaceAction({
    required String name,
    required String mode,
    String baseCurrency = 'VND',
    bool approvalRequired = false,
  }) async {
    if (localMode) {
      final prof = userProfile ?? await localStore.loadProfile();
      final bundle = localStore.createNewWorkspaceBundle(
        profile: prof,
        name: name,
        mode: mode,
        baseCurrency: baseCurrency,
        approvalRequired: approvalRequired,
      );
      await _commitLocalBundle(bundle);
      selectWorkspace(bundle.workspace.id);
      return bundle.workspace.id;
    }
    final wsId = await service.createWorkspace(
      user: user!,
      name: name,
      mode: mode,
      baseCurrency: baseCurrency,
      approvalRequired: approvalRequired,
    );
    selectWorkspace(wsId);
    return wsId;
  }

  Future<LedgerTransaction> recordTransactionAction({
    required String txType,
    required String title,
    String notes = '',
    required String payerMemberId,
    required String fundId,
    required String paymentAccountId,
    required int amount,
    required String splitMode,
    required List<TransactionSplit> splits,
    String parentTransactionId = '',
  }) async {
    final ws = activeWorkspace!;
    final cyc = activeCycle!;
    final actor = actorMember!;

    if (localMode) {
      final bundle = _localDb[ws.id]!;
      final now = DateTime.now().toUtc().toIso8601String();
      final nextSeq = bundle.workspace.nextServerSeq + 1;
      final txId = LedgerMath.generateId('tx');
      final tx = LedgerTransaction(
        id: txId,
        workspaceId: ws.id,
        cycleId: cyc.id,
        serverSeq: nextSeq,
        txType: txType,
        status: 'APPROVED',
        title: title.trim(),
        notes: notes.trim(),
        payerMemberId: payerMemberId,
        fundId: fundId,
        toFundId: '',
        paymentAccountId: paymentAccountId,
        toPaymentAccountId: '',
        originalAmount: amount,
        originalCurrency: ws.baseCurrency,
        exchangeRate: 1.0,
        baseAmount: amount,
        splitMode: splitMode,
        splits: splits,
        parentTransactionId: parentTransactionId,
        transferTag: '',
        eInvoiceTaxCode: '',
        eInvoiceNumber: '',
        receiptFilename: '',
        createdByUid: userProfile?.uid ?? 'local',
        createdByMemberId: actor.id,
        approvedByMemberId: actor.id,
        occurredAt: now,
        createdAt: now,
        updatedAt: now,
      );

      final updatedWs = Workspace(
        id: ws.id,
        name: ws.name,
        mode: ws.mode,
        baseCurrency: ws.baseCurrency,
        approvalRequired: ws.approvalRequired,
        defaultSettlementMode: ws.defaultSettlementMode,
        defaultRolloverMode: ws.defaultRolloverMode,
        ownerUid: ws.ownerUid,
        memberUids: ws.memberUids,
        memberEmails: ws.memberEmails,
        memberRoles: ws.memberRoles,
        nextServerSeq: nextSeq,
        lastClaimedMemberId: ws.lastClaimedMemberId,
        joinToken: ws.joinToken,
        archived: ws.archived,
        createdAt: ws.createdAt,
        updatedAt: now,
      );

      final log = AuditLog(
        id: LedgerMath.generateId('aud'),
        workspaceId: ws.id,
        actorUid: userProfile?.uid ?? 'local',
        actorMemberId: actor.id,
        actorName: actor.displayName,
        action: 'CREATE_TRANSACTION',
        entityType: 'TRANSACTION',
        entityId: txId,
        oldSummary: '',
        newSummary:
            '#$nextSeq [$txType/APPROVED] ${tx.title} (${LedgerMath.formatCurrency(amount, currency: ws.baseCurrency)})',
        createdAt: now,
      );

      await _commitLocalBundle(LocalWorkspaceBundle(
        workspace: updatedWs,
        members: bundle.members,
        funds: bundle.funds,
        accounts: bundle.accounts,
        cycles: bundle.cycles,
        transactions: [tx, ...bundle.transactions],
        contributionRequests: bundle.contributionRequests,
        recurringRules: bundle.recurringRules,
        auditLogs: [log, ...bundle.auditLogs],
      ));
      return tx;
    }

    return service.recordTransaction(
      workspace: ws,
      cycle: cyc,
      user: user!,
      actorMember: actor,
      txType: txType,
      title: title,
      notes: notes,
      payerMemberId: payerMemberId,
      fundId: fundId,
      paymentAccountId: paymentAccountId,
      originalAmount: amount,
      originalCurrency: ws.baseCurrency,
      exchangeRate: 1.0,
      baseAmount: amount,
      splitMode: splitMode,
      splits: splits,
      parentTransactionId: parentTransactionId,
    );
  }

  Future<void> reviewTransactionAction(LedgerTransaction tx, String newStatus) async {
    final ws = activeWorkspace!;
    final actor = actorMember!;
    if (localMode) {
      final bundle = _localDb[ws.id]!;
      final now = DateTime.now().toUtc().toIso8601String();
      final nextTxs = bundle.transactions.map((t) {
        if (t.id != tx.id) return t;
        return LedgerTransaction(
          id: t.id,
          workspaceId: t.workspaceId,
          cycleId: t.cycleId,
          serverSeq: t.serverSeq,
          txType: t.txType,
          status: newStatus,
          title: t.title,
          notes: t.notes,
          payerMemberId: t.payerMemberId,
          fundId: t.fundId,
          toFundId: t.toFundId,
          paymentAccountId: t.paymentAccountId,
          toPaymentAccountId: t.toPaymentAccountId,
          originalAmount: t.originalAmount,
          originalCurrency: t.originalCurrency,
          exchangeRate: t.exchangeRate,
          baseAmount: t.baseAmount,
          splitMode: t.splitMode,
          splits: t.splits,
          parentTransactionId: t.parentTransactionId,
          transferTag: t.transferTag,
          eInvoiceTaxCode: t.eInvoiceTaxCode,
          eInvoiceNumber: t.eInvoiceNumber,
          receiptFilename: t.receiptFilename,
          createdByUid: t.createdByUid,
          createdByMemberId: t.createdByMemberId,
          approvedByMemberId: actor.id,
          occurredAt: t.occurredAt,
          createdAt: t.createdAt,
          updatedAt: now,
        );
      }).toList();
      await _commitLocalBundle(LocalWorkspaceBundle(
        workspace: bundle.workspace,
        members: bundle.members,
        funds: bundle.funds,
        accounts: bundle.accounts,
        cycles: bundle.cycles,
        transactions: nextTxs,
        contributionRequests: bundle.contributionRequests,
        recurringRules: bundle.recurringRules,
        auditLogs: [
          AuditLog(
            id: LedgerMath.generateId('aud'),
            workspaceId: ws.id,
            actorUid: userProfile?.uid ?? 'local',
            actorMemberId: actor.id,
            actorName: actor.displayName,
            action: newStatus == 'APPROVED' ? 'APPROVE_TRANSACTION' : 'REJECT_TRANSACTION',
            entityType: 'TRANSACTION',
            entityId: tx.id,
            oldSummary: 'PENDING',
            newSummary: '$newStatus (#${tx.serverSeq} ${tx.title})',
            createdAt: now,
          ),
          ...bundle.auditLogs,
        ],
      ));
      return;
    }
    await service.reviewPendingTransaction(
      workspaceId: ws.id,
      tx: tx,
      newStatus: newStatus,
      user: user!,
      actorMember: actor,
    );
  }

  Future<void> reverseTransactionAction(LedgerTransaction originalTx) async {
    await recordTransactionAction(
      txType: 'REFUND',
      title: 'Hoàn tác #${originalTx.serverSeq}: ${originalTx.title}',
      notes: 'Bút toán đảo chuẩn kế toán cho #${originalTx.serverSeq}',
      payerMemberId: originalTx.payerMemberId,
      fundId: originalTx.fundId,
      paymentAccountId: originalTx.paymentAccountId,
      amount: originalTx.baseAmount,
      splitMode: originalTx.splitMode,
      splits: originalTx.splits,
      parentTransactionId: originalTx.id,
    );
  }

  Future<void> addMemberAction({
    required String displayName,
    String bankBin = '',
    String accountNo = '',
    String accountName = '',
  }) async {
    final ws = activeWorkspace!;
    final actor = actorMember!;
    if (localMode) {
      final bundle = _localDb[ws.id]!;
      final now = DateTime.now().toUtc().toIso8601String();
      final mem = WorkspaceMember(
        id: LedgerMath.generateId('mem'),
        workspaceId: ws.id,
        userId: '',
        displayName: displayName.trim(),
        memberKind: 'VIRTUAL_INDIVIDUAL',
        baseRole: 'MEMBER',
        defaultWeight: 1.0,
        sponsoredByMemberId: '',
        subGroupId: '',
        claimToken: LedgerMath.generateToken(16),
        status: 'ACTIVE',
        mergedIntoMemberId: '',
        paymentBankBin: bankBin.trim(),
        paymentAccountNo: accountNo.trim(),
        paymentAccountName: accountName.trim(),
        createdAt: now,
      );
      await _commitLocalBundle(LocalWorkspaceBundle(
        workspace: bundle.workspace,
        members: [...bundle.members, mem],
        funds: bundle.funds,
        accounts: bundle.accounts,
        cycles: bundle.cycles,
        transactions: bundle.transactions,
        contributionRequests: bundle.contributionRequests,
        recurringRules: bundle.recurringRules,
        auditLogs: bundle.auditLogs,
      ));
      return;
    }
    await service.addMember(
      workspace: ws,
      user: user!,
      actorMember: actor,
      displayName: displayName,
      paymentBankBin: bankBin,
      paymentAccountNo: accountNo,
      paymentAccountName: accountName,
    );
  }

  Future<void> closeCycleAction(Cycle cycle, {bool openNext = true}) async {
    final ws = activeWorkspace!;
    final actor = actorMember!;
    final metrics = LedgerMath.computeCycleMetrics(
      cycle: cycle,
      members: members,
      transactions: transactions,
    );
    final approvedCount = transactions
        .where((t) => t.cycleId == cycle.id && t.status == 'APPROVED')
        .length;

    if (localMode) {
      final bundle = _localDb[ws.id]!;
      final now = DateTime.now().toUtc().toIso8601String();
      final snap = CycleSummarySnapshot(
        totalContributions: metrics.totalContributions,
        totalExpenses: metrics.totalExpenses,
        poolBalance: metrics.poolBalance,
        approvedTxCount: approvedCount,
        pendingTxCount: metrics.pendingTxs.length,
        computedAt: now,
      );
      final updatedCycles = bundle.cycles.map((c) {
        if (c.id != cycle.id) return c;
        return Cycle(
          id: c.id,
          workspaceId: c.workspaceId,
          name: c.name,
          code: c.code,
          status: 'CLOSED',
          settlementMode: c.settlementMode,
          rolloverMode: c.rolloverMode,
          publicToken: c.publicToken,
          privacyMasked: c.privacyMasked,
          openingPoolBalance: c.openingPoolBalance,
          sourceCycleId: c.sourceCycleId,
          startDate: c.startDate,
          endDate: now.substring(0, 10),
          closedAt: now,
          closedSummary: snap,
          createdAt: c.createdAt,
        );
      }).toList();

      String? nextId;
      if (openNext) {
        final dt = DateTime.now();
        final nm = dt.month == 12 ? 1 : dt.month + 1;
        final ny = dt.month == 12 ? dt.year + 1 : dt.year;
        nextId = LedgerMath.generateId('cyc');
        updatedCycles.insert(
          0,
          Cycle(
            id: nextId,
            workspaceId: ws.id,
            name: 'Kỳ tháng $nm/$ny',
            code: 'T$nm-$ny',
            status: 'OPEN',
            settlementMode: ws.defaultSettlementMode,
            rolloverMode: ws.defaultRolloverMode,
            publicToken: LedgerMath.generateToken(16),
            privacyMasked: false,
            openingPoolBalance: metrics.poolBalance,
            sourceCycleId: cycle.id,
            startDate: now.substring(0, 10),
            endDate: '',
            closedAt: '',
            createdAt: now,
          ),
        );
      }
      await _commitLocalBundle(LocalWorkspaceBundle(
        workspace: bundle.workspace,
        members: bundle.members,
        funds: bundle.funds,
        accounts: bundle.accounts,
        cycles: updatedCycles,
        transactions: bundle.transactions,
        contributionRequests: bundle.contributionRequests,
        recurringRules: bundle.recurringRules,
        auditLogs: bundle.auditLogs,
      ));
      if (nextId != null) selectCycle(nextId);
      return;
    }

    final nextId = await service.closeCycleWithSnapshot(
      workspace: ws,
      cycle: cycle,
      metrics: metrics,
      approvedTxCount: approvedCount,
      user: user!,
      actorMember: actor,
      openNextCycle: openNext,
    );
    if (nextId != null) selectCycle(nextId);
  }

  Future<void> markContributionPaidAction(ContributionRequest req) async {
    final ws = activeWorkspace!;
    final accId = accounts.isNotEmpty ? accounts.first.id : '';
    if (accId.isEmpty) return;

    if (localMode) {
      final rem = req.remainingAmount;
      if (rem > 0) {
        await recordTransactionAction(
          txType: 'CONTRIBUTION',
          title: req.title,
          notes: 'Thu quỹ theo mã ${req.referenceCode}',
          payerMemberId: req.memberId,
          fundId: req.fundId,
          paymentAccountId: accId,
          amount: rem,
          splitMode: 'NONE',
          splits: const [],
        );
      }
      final bundle = _localDb[ws.id]!;
      final nextReqs = bundle.contributionRequests.map((r) {
        if (r.id != req.id) return r;
        return ContributionRequest(
          id: r.id,
          workspaceId: r.workspaceId,
          cycleId: r.cycleId,
          memberId: r.memberId,
          fundId: r.fundId,
          kind: r.kind,
          title: r.title,
          referenceCode: r.referenceCode,
          expectedAmount: r.expectedAmount,
          paidAmount: r.paidAmount + rem,
          prepaidCreditApplied: r.prepaidCreditApplied,
          openingDebtAdded: r.openingDebtAdded,
          status: 'PAID',
          dueDate: r.dueDate,
          createdAt: r.createdAt,
        );
      }).toList();
      await _commitLocalBundle(LocalWorkspaceBundle(
        workspace: bundle.workspace,
        members: bundle.members,
        funds: bundle.funds,
        accounts: bundle.accounts,
        cycles: bundle.cycles,
        transactions: bundle.transactions,
        contributionRequests: nextReqs,
        recurringRules: bundle.recurringRules,
        auditLogs: bundle.auditLogs,
      ));
      return;
    }

    await service.markContributionPaid(
      workspace: ws,
      cycle: activeCycle!,
      req: req,
      paymentAccountId: accId,
      user: user!,
      actorMember: actorMember!,
    );
  }

  Future<void> resetLocalData() async {
    _localDb = await localStore.resetToSeed();
    await _bootLocalMode();
  }

  Future<Workspace> importBackupJsonAction(String rawJson) async {
    final bundle = localStore.parseFundHubBackupJson(rawJson);
    localMode = true;
    await _commitLocalBundle(bundle);
    activeCycleId = null;
    selectWorkspace(bundle.workspace.id);
    return bundle.workspace;
  }

  String? exportActiveWorkspaceJson() {
    final ws = activeWorkspace;
    if (ws == null) return null;
    final bundle = _localDb[ws.id] ??
        LocalWorkspaceBundle(
          workspace: ws,
          members: members,
          funds: funds,
          accounts: accounts,
          cycles: cycles,
          transactions: transactions,
          contributionRequests: contributionRequests,
          recurringRules: recurringRules,
          auditLogs: auditLogs,
        );
    return localStore.exportFundHubBackupJson(bundle);
  }

  // ==================== GETTERS & PREFS ====================

  Workspace? get activeWorkspace {
    if (activeWorkspaceId == null) return null;
    for (final w in workspaces) {
      if (w.id == activeWorkspaceId) return w;
    }
    return null;
  }

  Cycle? get activeCycle {
    if (activeCycleId == null) return null;
    for (final c in cycles) {
      if (c.id == activeCycleId) return c;
    }
    return null;
  }

  WorkspaceMember? get actorMember {
    if (members.isEmpty) return null;
    if (localMode) return members.first;
    if (user == null) return null;
    for (final m in members) {
      if (m.userId == user!.uid && m.status == 'ACTIVE') return m;
    }
    return members.first;
  }

  bool get isAdmin {
    if (localMode && activeWorkspace != null) return true;
    final ws = activeWorkspace;
    final u = user;
    if (ws == null || u == null) return false;
    return ws.isAdminUid(u.uid);
  }

  bool get isApprover {
    if (localMode && activeWorkspace != null) return true;
    final ws = activeWorkspace;
    final u = user;
    if (ws == null || u == null) return false;
    return ws.isApproverUid(u.uid);
  }

  int get pendingApprovalCount =>
      transactions.where((t) => t.status == 'PENDING').length;

  CycleLedgerMetrics get cycleMetrics => LedgerMath.computeCycleMetrics(
        cycle: activeCycle,
        members: members,
        transactions: transactions,
      );

  ({Map<String, FundBalance> fundBalances, Map<String, int> accountBalances})
      get fundAndAccountBalances => LedgerMath.computeFundAndAccountBalances(
            funds: funds,
            accounts: accounts,
            transactions: transactions,
          );

  String fmtMoney(int amount, {bool showSign = false, bool bypassPrivacy = false}) {
    return LedgerMath.formatCurrency(
      amount,
      currency: activeWorkspace?.baseCurrency ?? 'VND',
      showSign: showSign,
      privacyMask: bypassPrivacy ? false : privacyMode,
    );
  }

  String fmtName(String name) => LedgerMath.maskDisplayName(
        name,
        privacyMask: privacyMode,
        maskNames: privacyMaskNames,
      );

  String fmtAccountNo(String accountNo) =>
      LedgerMath.maskBankAccount(accountNo, privacyMask: privacyMode);

  void togglePrivacyMode() {
    if (hapticFeedback) HapticFeedback.lightImpact();
    privacyMode = !privacyMode;
    _savePrefs();
    notifyListeners();
  }

  void setPrivacyMaskNames(bool value) {
    privacyMaskNames = value;
    _savePrefs();
    notifyListeners();
  }

  void setPrivacyAutoHide(bool value) {
    privacyAutoHideOnBackground = value;
    _savePrefs();
    notifyListeners();
  }

  void setHapticFeedback(bool value) {
    hapticFeedback = value;
    _savePrefs();
    notifyListeners();
  }

  void setRememberLastWorkspace(bool value) {
    rememberLastWorkspace = value;
    _savePrefs();
    if (value && activeWorkspaceId != null) {
      _persistLastWorkspace(activeWorkspaceId);
    }
    notifyListeners();
  }

  void toggleLang() {
    lang = lang == 'vi' ? 'en' : 'vi';
    _savePrefs();
    notifyListeners();
  }

  Future<void> saveUserProfilePayment({
    required String displayName,
    required String bankBin,
    required String accountNo,
    required String accountName,
  }) async {
    final current = userProfile;
    if (current == null) return;
    final now = DateTime.now().toUtc().toIso8601String();
    final updated = UserProfile(
      uid: current.uid,
      email: current.email,
      displayName: displayName.trim().isEmpty ? current.displayName : displayName.trim(),
      preferredLang: current.preferredLang,
      paymentBankBin: bankBin.trim(),
      paymentAccountNo: accountNo.trim(),
      paymentAccountName: accountName.trim(),
      createdAt: current.createdAt,
      updatedAt: now,
    );
    if (localMode) {
      userProfile = updated;
      await localStore.saveProfile(updated);
      notifyListeners();
      return;
    }
    userProfile = await service.updateUserProfilePayment(
      current: current,
      displayName: displayName,
      bankBin: bankBin,
      accountNo: accountNo,
      accountName: accountName,
    );
    notifyListeners();
  }

  Future<void> signInWithGoogle() async {
    signingIn = true;
    notifyListeners();
    try {
      await service.signInWithGoogle();
    } finally {
      signingIn = false;
      notifyListeners();
    }
  }

  Future<void> signOut() async {
    if (isCloudConnected) {
      await service.signOut();
    }
    await _bootLocalMode();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _authSub?.cancel();
    _wsSub?.cancel();
    _clearSubCollections();
    super.dispose();
  }
}

import 'dart:async';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/demo_data.dart';
import '../core/ledger_math.dart';
import '../models/ledger_models.dart';
import '../services/firestore_ledger_service.dart';

class AppController extends ChangeNotifier with WidgetsBindingObserver {
  final FirestoreLedgerService service = FirestoreLedgerService();

  User? user;
  UserProfile? userProfile;
  bool authLoading = true;
  bool signingIn = false;
  bool demoMode = false;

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
    notifyListeners();

    try {
      _authSub = service.authStateChanges().listen((u) async {
        user = u;
        authLoading = false;
        if (u != null) {
          demoMode = false;
          try {
            userProfile = await service.upsertUserProfile(u, lang: lang);
          } catch (_) {}
          _wsRestoreDone = false;
          _subscribeWorkspaces(u.uid);
        } else {
          // Open directly in Demo Mode so user can preview the full native UI immediately
          enterDemoMode();
          return;
        }
        notifyListeners();
      });
    } catch (_) {
      authLoading = false;
      enterDemoMode();
    }
  }

  void enterDemoMode() {
    demoMode = true;
    authLoading = false;
    userProfile = DemoSeedData.profile();
    workspaces = DemoSeedData.workspaces();
    activeWorkspaceId = null;
    selectWorkspace(workspaces.first.id, persist: false);
  }

  void exitDemoMode() {
    demoMode = false;
    userProfile = null;
    _clearWorkspaceData();
    notifyListeners();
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
    if (!rememberLastWorkspace && user != null) {
      await prefs.remove('fh_last_ws_${user!.uid}');
    }
  }

  Future<void> _persistLastWorkspace(String? wsId) async {
    final uid = user?.uid;
    if (uid == null || !rememberLastWorkspace) return;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('fh_last_ws_$uid', wsId ?? '');
  }

  void _subscribeWorkspaces(String uid) {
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
          // If user has never stored a preference, open the first fund by default
          if (last == null) {
            selectWorkspace(list.first.id, persist: true);
            return;
          }
          // last == '' means user intentionally left on All Funds
          activeWorkspaceId = null;
          _clearSubCollections();
          notifyListeners();
          return;
        }
        // rememberLastWorkspace == false -> stay on All Funds directory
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
    activeWorkspaceId = wsId;
    activeCycleId = null;
    _clearSubCollections();
    if (demoMode) {
      members = DemoSeedData.members(wsId);
      funds = DemoSeedData.funds(wsId);
      accounts = DemoSeedData.accounts(wsId);
      cycles = DemoSeedData.cycles(wsId);
      activeCycleId = cycles.isNotEmpty ? cycles.first.id : null;
      transactions = DemoSeedData.transactions(wsId);
      contributionRequests = DemoSeedData.contributionRequests(wsId);
      recurringRules = DemoSeedData.recurringRules(wsId);
      auditLogs = DemoSeedData.auditLogs(wsId);
      notifyListeners();
      return;
    }
    if (persist) {
      _persistLastWorkspace(wsId);
    }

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
    _clearSubCollections();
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

  void _clearWorkspaceData() {
    _wsSub?.cancel();
    workspaces = [];
    activeWorkspaceId = null;
    activeCycleId = null;
    _clearSubCollections();
  }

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
    if (demoMode) return members.first;
    if (user == null) return null;
    for (final m in members) {
      if (m.userId == user!.uid && m.status == 'ACTIVE') return m;
    }
    return members.first;
  }

  bool get isAdmin {
    if (demoMode && activeWorkspace != null) return true;
    final ws = activeWorkspace;
    final u = user;
    if (ws == null || u == null) return false;
    return ws.isAdminUid(u.uid);
  }

  bool get isApprover {
    if (demoMode && activeWorkspace != null) return true;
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
    if (demoMode) {
      exitDemoMode();
      return;
    }
    await service.signOut();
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

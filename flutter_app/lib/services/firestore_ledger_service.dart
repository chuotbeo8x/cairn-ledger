import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:google_sign_in/google_sign_in.dart';

import '../core/ledger_math.dart';
import '../firebase_options.dart';
import '../models/ledger_models.dart';

class FirestoreLedgerService {
  final FirebaseAuth _auth = FirebaseAuth.instance;
  final FirebaseFirestore _db = FirebaseFirestore.instanceFor(
    app: Firebase.app(),
    databaseId: DefaultFirebaseOptions.firestoreDatabaseId,
  );

  Stream<User?> authStateChanges() => _auth.authStateChanges();
  User? get currentUser => _auth.currentUser;

  Future<UserCredential> signInWithGoogle() async {
    if (kIsWeb) {
      final provider = GoogleAuthProvider()
        ..setCustomParameters({'prompt': 'select_account'});
      return _auth.signInWithPopup(provider);
    }
    final googleSignIn = GoogleSignIn(scopes: ['email', 'profile']);
    final account = await googleSignIn.signIn();
    if (account == null) {
      throw Exception('Người dùng đã hủy đăng nhập Google.');
    }
    final googleAuth = await account.authentication;
    final credential = GoogleAuthProvider.credential(
      accessToken: googleAuth.accessToken,
      idToken: googleAuth.idToken,
    );
    return _auth.signInWithCredential(credential);
  }

  Future<void> signOut() async {
    if (!kIsWeb) {
      try {
        await GoogleSignIn().signOut();
      } catch (_) {}
    }
    await _auth.signOut();
  }

  Future<UserProfile> upsertUserProfile(User user, {String lang = 'vi'}) async {
    final ref = _db.collection('users').doc(user.uid);
    final now = DateTime.now().toUtc().toIso8601String();
    final snap = await ref.get();
    if (snap.exists && snap.data() != null) {
      final existing = UserProfile.fromMap(snap.data()!);
      final updated = UserProfile(
        uid: existing.uid,
        email: user.email ?? existing.email,
        displayName: existing.displayName.isNotEmpty
            ? existing.displayName
            : (user.displayName ?? 'Thành viên'),
        preferredLang: existing.preferredLang,
        createdAt: existing.createdAt,
        updatedAt: now,
      );
      await ref.update({
        'email': updated.email,
        'display_name': updated.displayName,
        'updated_at': now,
      });
      return updated;
    }

    final profile = UserProfile(
      uid: user.uid,
      email: user.email ?? '',
      displayName: user.displayName ?? user.email?.split('@').first ?? 'Thành viên',
      preferredLang: lang,
      createdAt: now,
      updatedAt: now,
    );
    await ref.set(profile.toMap());
    return profile;
  }

  Stream<List<Workspace>> streamWorkspaces(String uid) {
    return _db
        .collection('workspaces')
        .where('member_uids', arrayContains: uid)
        .snapshots()
        .map((snap) {
      final list = snap.docs
          .map((d) => Workspace.fromMap(d.data()))
          .where((w) => !w.archived)
          .toList();
      list.sort((a, b) => b.createdAt.compareTo(a.createdAt));
      return list;
    });
  }

  Stream<List<WorkspaceMember>> streamMembers(String wsId) => _db
      .collection('workspaces')
      .doc(wsId)
      .collection('members')
      .snapshots()
      .map((s) => s.docs.map((d) => WorkspaceMember.fromMap(d.data())).toList());

  Stream<List<Fund>> streamFunds(String wsId) => _db
      .collection('workspaces')
      .doc(wsId)
      .collection('funds')
      .snapshots()
      .map((s) => s.docs.map((d) => Fund.fromMap(d.data())).toList());

  Stream<List<PaymentAccount>> streamAccounts(String wsId) => _db
      .collection('workspaces')
      .doc(wsId)
      .collection('payment_accounts')
      .snapshots()
      .map((s) => s.docs.map((d) => PaymentAccount.fromMap(d.data())).toList());

  Stream<List<Cycle>> streamCycles(String wsId) => _db
      .collection('workspaces')
      .doc(wsId)
      .collection('cycles')
      .snapshots()
      .map((s) {
        final list = s.docs.map((d) => Cycle.fromMap(d.data())).toList();
        list.sort((a, b) => b.createdAt.compareTo(a.createdAt));
        return list;
      });

  Stream<List<LedgerTransaction>> streamTransactions(String wsId) => _db
      .collection('workspaces')
      .doc(wsId)
      .collection('transactions')
      .snapshots()
      .map((s) {
        final list =
            s.docs.map((d) => LedgerTransaction.fromMap(d.data())).toList();
        list.sort((a, b) => b.serverSeq.compareTo(a.serverSeq));
        return list;
      });

  Future<String> createWorkspace({
    required User user,
    required String name,
    required String mode,
    String baseCurrency = 'VND',
    bool approvalRequired = false,
  }) async {
    final now = DateTime.now().toUtc().toIso8601String();
    final wsId = LedgerMath.generateId('ws');
    final ownerMemberId = LedgerMath.generateId('mem');
    final fundId = LedgerMath.generateId('fnd');
    final accId = LedgerMath.generateId('acc');
    final cycleId = LedgerMath.generateId('cyc');

    final ws = Workspace(
      id: wsId,
      name: name.trim(),
      mode: mode,
      baseCurrency: baseCurrency,
      approvalRequired: approvalRequired,
      defaultSettlementMode: mode == 'ORGANIZATION' ? 'POOL_ONLY' : 'HYBRID',
      defaultRolloverMode: 'FULL_ROLLOVER',
      ownerUid: user.uid,
      memberUids: [user.uid],
      memberRoles: {user.uid: 'OWNER'},
      nextServerSeq: 0,
      lastClaimedMemberId: '',
      archived: false,
      createdAt: now,
      updatedAt: now,
    );

    final ownerMember = WorkspaceMember(
      id: ownerMemberId,
      workspaceId: wsId,
      userId: user.uid,
      displayName: user.displayName ?? user.email?.split('@').first ?? 'Chủ quỹ',
      memberKind: 'REAL',
      baseRole: 'OWNER',
      defaultWeight: 1.0,
      sponsoredByMemberId: '',
      subGroupId: '',
      claimToken: '',
      status: 'ACTIVE',
      mergedIntoMemberId: '',
      paymentBankBin: '',
      paymentAccountNo: '',
      paymentAccountName: '',
      createdAt: now,
    );

    final defaultFund = Fund(
      id: fundId,
      workspaceId: wsId,
      name: mode == 'PERSONAL' ? 'Quỹ Sinh Hoạt' : 'Quỹ Chung',
      code: 'MAIN',
      budgetCap: 0,
      subGroupId: '',
      isActive: true,
      createdAt: now,
    );

    final defaultAccount = PaymentAccount(
      id: accId,
      workspaceId: wsId,
      name: 'Tiền mặt / Tài khoản chính',
      accountType: 'CASH',
      bankBin: '',
      bankName: '',
      accountNumber: '',
      accountHolder: ownerMember.displayName,
      openingBalance: 0,
      currency: baseCurrency,
      createdAt: now,
    );

    final nowDt = DateTime.now();
    final cycleCode = 'T${nowDt.month}-${nowDt.year}';
    final defaultCycle = Cycle(
      id: cycleId,
      workspaceId: wsId,
      name: 'Kỳ tháng ${nowDt.month}/${nowDt.year}',
      code: cycleCode,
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

    final wsRef = _db.collection('workspaces').doc(wsId);
    await wsRef.set(ws.toMap());
    await Future.wait([
      wsRef.collection('members').doc(ownerMemberId).set(ownerMember.toMap()),
      wsRef.collection('funds').doc(fundId).set(defaultFund.toMap()),
      wsRef.collection('payment_accounts').doc(accId).set(defaultAccount.toMap()),
      wsRef.collection('cycles').doc(cycleId).set(defaultCycle.toMap()),
    ]);
    return wsId;
  }

  /// Record an immutable ledger transaction with atomic monotonic server_seq increment.
  Future<LedgerTransaction> recordTransaction({
    required Workspace workspace,
    required Cycle cycle,
    required User user,
    required WorkspaceMember actorMember,
    required String txType,
    required String title,
    required String notes,
    required String payerMemberId,
    required String fundId,
    required String paymentAccountId,
    required int originalAmount,
    required String originalCurrency,
    required double exchangeRate,
    required int baseAmount,
    required String splitMode,
    required List<TransactionSplit> splits,
    String parentTransactionId = '',
    String occurredAt = '',
  }) async {
    final now = DateTime.now().toUtc().toIso8601String();
    final txId = LedgerMath.generateId('tx');
    final isManager =
        actorMember.baseRole == 'OWNER' || actorMember.baseRole == 'ADMIN';
    final status = (workspace.approvalRequired && !isManager)
        ? 'PENDING'
        : 'APPROVED';

    final wsRef = _db.collection('workspaces').doc(workspace.id);
    final txRef = wsRef.collection('transactions').doc(txId);

    late LedgerTransaction createdTx;

    await _db.runTransaction((txn) async {
      final wsSnap = await txn.get(wsRef);
      final currentSeq = (wsSnap.data()?['next_server_seq'] as num?)?.toInt() ?? 0;
      final nextSeq = currentSeq + 1;

      createdTx = LedgerTransaction(
        id: txId,
        workspaceId: workspace.id,
        cycleId: cycle.id,
        serverSeq: nextSeq,
        txType: txType,
        status: status,
        title: title.trim(),
        notes: notes.trim(),
        payerMemberId: payerMemberId,
        fundId: fundId,
        toFundId: '',
        paymentAccountId: paymentAccountId,
        toPaymentAccountId: '',
        originalAmount: originalAmount,
        originalCurrency: originalCurrency,
        exchangeRate: exchangeRate,
        baseAmount: baseAmount,
        splitMode: splitMode,
        splits: splits,
        parentTransactionId: parentTransactionId,
        transferTag: '',
        eInvoiceTaxCode: '',
        eInvoiceNumber: '',
        receiptFilename: '',
        createdByUid: user.uid,
        createdByMemberId: actorMember.id,
        approvedByMemberId: status == 'APPROVED' ? actorMember.id : '',
        occurredAt: occurredAt.isNotEmpty ? occurredAt : now,
        createdAt: now,
        updatedAt: now,
      );

      txn.update(wsRef, {
        'next_server_seq': nextSeq,
        'updated_at': now,
      });
      txn.set(txRef, createdTx.toMap());
    });

    await _writeAuditLog(
      workspaceId: workspace.id,
      actorUid: user.uid,
      actorMember: actorMember,
      action: 'CREATE_TRANSACTION',
      entityType: 'TRANSACTION',
      entityId: txId,
      oldSummary: '',
      newSummary:
          '#${createdTx.serverSeq} [$txType/$status] $title (${LedgerMath.formatCurrency(baseAmount, currency: workspace.baseCurrency)})',
    );

    return createdTx;
  }

  /// Approve or Reject a PENDING transaction (respects firestore.rules immutability).
  Future<void> reviewPendingTransaction({
    required String workspaceId,
    required LedgerTransaction tx,
    required String newStatus, // APPROVED | REJECTED
    required User user,
    required WorkspaceMember actorMember,
  }) async {
    final now = DateTime.now().toUtc().toIso8601String();
    await _db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('transactions')
        .doc(tx.id)
        .update({
      'status': newStatus,
      'approved_by_member_id': actorMember.id,
      'updated_at': now,
    });

    await _writeAuditLog(
      workspaceId: workspaceId,
      actorUid: user.uid,
      actorMember: actorMember,
      action: newStatus == 'APPROVED' ? 'APPROVE_TRANSACTION' : 'REJECT_TRANSACTION',
      entityType: 'TRANSACTION',
      entityId: tx.id,
      oldSummary: 'PENDING',
      newSummary: '$newStatus (#${tx.serverSeq} ${tx.title})',
    );
  }

  /// Accounting-compliant reversal: appends a REFUND offsetting an APPROVED transaction.
  Future<LedgerTransaction> createReversalRefund({
    required Workspace workspace,
    required Cycle cycle,
    required LedgerTransaction originalTx,
    required User user,
    required WorkspaceMember actorMember,
    String reason = '',
  }) {
    return recordTransaction(
      workspace: workspace,
      cycle: cycle,
      user: user,
      actorMember: actorMember,
      txType: 'REFUND',
      title: 'Hoàn tác #${originalTx.serverSeq}: ${originalTx.title}',
      notes: reason.isNotEmpty
          ? reason
          : 'Bút toán đảo chuẩn kế toán cho giao dịch #${originalTx.serverSeq}',
      payerMemberId: originalTx.payerMemberId,
      fundId: originalTx.fundId,
      paymentAccountId: originalTx.paymentAccountId,
      originalAmount: originalTx.originalAmount,
      originalCurrency: originalTx.originalCurrency,
      exchangeRate: originalTx.exchangeRate,
      baseAmount: originalTx.baseAmount,
      splitMode: originalTx.splitMode,
      splits: originalTx.splits,
      parentTransactionId: originalTx.id,
    );
  }

  Future<void> _writeAuditLog({
    required String workspaceId,
    required String actorUid,
    required WorkspaceMember actorMember,
    required String action,
    required String entityType,
    required String entityId,
    required String oldSummary,
    required String newSummary,
  }) async {
    final logId = LedgerMath.generateId('aud');
    final now = DateTime.now().toUtc().toIso8601String();
    final log = AuditLog(
      id: logId,
      workspaceId: workspaceId,
      actorUid: actorUid,
      actorMemberId: actorMember.id,
      actorName: actorMember.displayName,
      action: action,
      entityType: entityType,
      entityId: entityId,
      oldSummary: oldSummary,
      newSummary: newSummary,
      createdAt: now,
    );
    await _db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('audit_logs')
        .doc(logId)
        .set(log.toMap());
  }

  Stream<List<ContributionRequest>> streamContributionRequests(String wsId) => _db
      .collection('workspaces')
      .doc(wsId)
      .collection('contribution_requests')
      .snapshots()
      .map((s) {
        final list = s.docs
            .map((d) => ContributionRequest.fromMap(d.data()))
            .toList();
        list.sort((a, b) => b.createdAt.compareTo(a.createdAt));
        return list;
      });

  Stream<List<RecurringRule>> streamRecurringRules(String wsId) => _db
      .collection('workspaces')
      .doc(wsId)
      .collection('recurring_rules')
      .snapshots()
      .map((s) {
        final list =
            s.docs.map((d) => RecurringRule.fromMap(d.data())).toList();
        list.sort((a, b) => b.createdAt.compareTo(a.createdAt));
        return list;
      });

  Stream<List<AuditLog>> streamAuditLogs(String wsId) => _db
      .collection('workspaces')
      .doc(wsId)
      .collection('audit_logs')
      .snapshots()
      .map((s) {
        final list = s.docs.map((d) => AuditLog.fromMap(d.data())).toList();
        list.sort((a, b) => b.createdAt.compareTo(a.createdAt));
        return list;
      });

  Future<UserProfile> updateUserProfilePayment({
    required UserProfile current,
    required String displayName,
    required String bankBin,
    required String accountNo,
    required String accountName,
  }) async {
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
    await _db.collection('users').doc(current.uid).update({
      'display_name': updated.displayName,
      'payment_bank_bin': updated.paymentBankBin,
      'payment_account_no': updated.paymentAccountNo,
      'payment_account_name': updated.paymentAccountName,
      'updated_at': now,
    });
    return updated;
  }

  Future<void> addMember({
    required Workspace workspace,
    required User user,
    required WorkspaceMember actorMember,
    required String displayName,
    String memberKind = 'VIRTUAL_INDIVIDUAL',
    String baseRole = 'MEMBER',
    double defaultWeight = 1.0,
    String paymentBankBin = '',
    String paymentAccountNo = '',
    String paymentAccountName = '',
  }) async {
    final now = DateTime.now().toUtc().toIso8601String();
    final memId = LedgerMath.generateId('mem');
    final member = WorkspaceMember(
      id: memId,
      workspaceId: workspace.id,
      userId: '',
      displayName: displayName.trim(),
      memberKind: memberKind,
      baseRole: baseRole,
      defaultWeight: defaultWeight,
      sponsoredByMemberId: '',
      subGroupId: '',
      claimToken: LedgerMath.generateToken(16),
      status: 'ACTIVE',
      mergedIntoMemberId: '',
      paymentBankBin: paymentBankBin.trim(),
      paymentAccountNo: paymentAccountNo.trim(),
      paymentAccountName: paymentAccountName.trim(),
      createdAt: now,
    );
    await _db
        .collection('workspaces')
        .doc(workspace.id)
        .collection('members')
        .doc(memId)
        .set(member.toMap());
    await _writeAuditLog(
      workspaceId: workspace.id,
      actorUid: user.uid,
      actorMember: actorMember,
      action: 'CREATE_MEMBER',
      entityType: 'MEMBER',
      entityId: memId,
      oldSummary: '',
      newSummary: '${member.displayName} (${member.memberKind})',
    );
  }

  Future<void> addFund({
    required Workspace workspace,
    required User user,
    required WorkspaceMember actorMember,
    required String name,
    required String code,
    int budgetCap = 0,
  }) async {
    final now = DateTime.now().toUtc().toIso8601String();
    final fundId = LedgerMath.generateId('fnd');
    final fund = Fund(
      id: fundId,
      workspaceId: workspace.id,
      name: name.trim(),
      code: code.trim().toUpperCase(),
      budgetCap: budgetCap,
      subGroupId: '',
      isActive: true,
      createdAt: now,
    );
    await _db
        .collection('workspaces')
        .doc(workspace.id)
        .collection('funds')
        .doc(fundId)
        .set(fund.toMap());
    await _writeAuditLog(
      workspaceId: workspace.id,
      actorUid: user.uid,
      actorMember: actorMember,
      action: 'CREATE_FUND',
      entityType: 'FUND',
      entityId: fundId,
      oldSummary: '',
      newSummary: '${fund.name} [${fund.code}]',
    );
  }

  Future<void> addPaymentAccount({
    required Workspace workspace,
    required User user,
    required WorkspaceMember actorMember,
    required String name,
    required String accountType,
    String bankBin = '',
    String bankName = '',
    String accountNumber = '',
    String accountHolder = '',
    int openingBalance = 0,
  }) async {
    final now = DateTime.now().toUtc().toIso8601String();
    final accId = LedgerMath.generateId('acc');
    final acc = PaymentAccount(
      id: accId,
      workspaceId: workspace.id,
      name: name.trim(),
      accountType: accountType,
      bankBin: bankBin.trim(),
      bankName: bankName.trim(),
      accountNumber: accountNumber.trim(),
      accountHolder: accountHolder.trim(),
      openingBalance: openingBalance,
      currency: workspace.baseCurrency,
      createdAt: now,
    );
    await _db
        .collection('workspaces')
        .doc(workspace.id)
        .collection('payment_accounts')
        .doc(accId)
        .set(acc.toMap());
    await _writeAuditLog(
      workspaceId: workspace.id,
      actorUid: user.uid,
      actorMember: actorMember,
      action: 'CREATE_ACCOUNT',
      entityType: 'ACCOUNT',
      entityId: accId,
      oldSummary: '',
      newSummary: '${acc.name} (${acc.accountType})',
    );
  }

  Future<String> createCycle({
    required Workspace workspace,
    required User user,
    required WorkspaceMember actorMember,
    required String name,
    required String code,
    int openingPoolBalance = 0,
    String sourceCycleId = '',
  }) async {
    final now = DateTime.now().toUtc().toIso8601String();
    final cycleId = LedgerMath.generateId('cyc');
    final cycle = Cycle(
      id: cycleId,
      workspaceId: workspace.id,
      name: name.trim(),
      code: code.trim().toUpperCase(),
      status: 'OPEN',
      settlementMode: workspace.defaultSettlementMode,
      rolloverMode: workspace.defaultRolloverMode,
      publicToken: LedgerMath.generateToken(16),
      privacyMasked: false,
      openingPoolBalance: openingPoolBalance,
      sourceCycleId: sourceCycleId,
      startDate: now.substring(0, 10),
      endDate: '',
      closedAt: '',
      createdAt: now,
    );
    await _db
        .collection('workspaces')
        .doc(workspace.id)
        .collection('cycles')
        .doc(cycleId)
        .set(cycle.toMap());
    await _writeAuditLog(
      workspaceId: workspace.id,
      actorUid: user.uid,
      actorMember: actorMember,
      action: 'CREATE_CYCLE',
      entityType: 'CYCLE',
      entityId: cycleId,
      oldSummary: '',
      newSummary: '${cycle.name} (${cycle.code})',
    );
    return cycleId;
  }

  /// Close an open cycle, writing its immutable CycleSummarySnapshot, and optionally open the next cycle.
  Future<String?> closeCycleWithSnapshot({
    required Workspace workspace,
    required Cycle cycle,
    required CycleLedgerMetrics metrics,
    required int approvedTxCount,
    required User user,
    required WorkspaceMember actorMember,
    bool openNextCycle = true,
    String? nextCycleName,
    String? nextCycleCode,
  }) async {
    final now = DateTime.now().toUtc().toIso8601String();
    final summary = CycleSummarySnapshot(
      totalContributions: metrics.totalContributions,
      totalExpenses: metrics.totalExpenses,
      poolBalance: metrics.poolBalance,
      approvedTxCount: approvedTxCount,
      pendingTxCount: metrics.pendingTxs.length,
      computedAt: now,
    );

    await _db
        .collection('workspaces')
        .doc(workspace.id)
        .collection('cycles')
        .doc(cycle.id)
        .update({
      'status': 'CLOSED',
      'end_date': now.substring(0, 10),
      'closed_at': now,
      'closed_summary': summary.toMap(),
    });

    await _writeAuditLog(
      workspaceId: workspace.id,
      actorUid: user.uid,
      actorMember: actorMember,
      action: 'CLOSE_CYCLE',
      entityType: 'CYCLE',
      entityId: cycle.id,
      oldSummary: cycle.status,
      newSummary:
          'CLOSED (Pool: ${LedgerMath.formatCurrency(metrics.poolBalance, currency: workspace.baseCurrency)})',
    );

    if (!openNextCycle) return null;
    final dt = DateTime.now();
    final nextMonth = dt.month == 12 ? 1 : dt.month + 1;
    final nextYear = dt.month == 12 ? dt.year + 1 : dt.year;
    return createCycle(
      workspace: workspace,
      user: user,
      actorMember: actorMember,
      name: (nextCycleName != null && nextCycleName.trim().isNotEmpty)
          ? nextCycleName.trim()
          : 'Kỳ tháng $nextMonth/$nextYear',
      code: (nextCycleCode != null && nextCycleCode.trim().isNotEmpty)
          ? nextCycleCode.trim().toUpperCase()
          : 'T$nextMonth-$nextYear',
      openingPoolBalance: metrics.poolBalance,
      sourceCycleId: cycle.id,
    );
  }

  Future<void> createContributionRequestsBatch({
    required Workspace workspace,
    required Cycle cycle,
    required List<WorkspaceMember> targetMembers,
    required String fundId,
    required String title,
    required int amountPerMember,
    required String dueDate,
    required User user,
    required WorkspaceMember actorMember,
  }) async {
    final now = DateTime.now().toUtc().toIso8601String();
    final batch = _db.batch();
    final col = _db
        .collection('workspaces')
        .doc(workspace.id)
        .collection('contribution_requests');

    for (final m in targetMembers) {
      final reqId = LedgerMath.generateId('creq');
      final refCode =
          'FH${cycle.code.replaceAll(RegExp(r'[^A-Za-z0-9]'), '').toUpperCase()}${reqId.substring(reqId.length - 4).toUpperCase()}';
      final req = ContributionRequest(
        id: reqId,
        workspaceId: workspace.id,
        cycleId: cycle.id,
        memberId: m.id,
        fundId: fundId,
        kind: 'FIXED_QUOTA',
        title: title.trim(),
        referenceCode: refCode,
        expectedAmount: amountPerMember,
        paidAmount: 0,
        prepaidCreditApplied: 0,
        openingDebtAdded: 0,
        status: 'UNPAID',
        dueDate: dueDate,
        createdAt: now,
      );
      batch.set(col.doc(reqId), req.toMap());
    }
    await batch.commit();

    await _writeAuditLog(
      workspaceId: workspace.id,
      actorUid: user.uid,
      actorMember: actorMember,
      action: 'CREATE_CONTRIBUTION_BATCH',
      entityType: 'CONTRIBUTION_REQUEST',
      entityId: cycle.id,
      oldSummary: '',
      newSummary:
          '$title (${targetMembers.length} TV × ${LedgerMath.formatCurrency(amountPerMember, currency: workspace.baseCurrency)})',
    );
  }

  Future<void> markContributionPaid({
    required Workspace workspace,
    required Cycle cycle,
    required ContributionRequest req,
    required String paymentAccountId,
    required User user,
    required WorkspaceMember actorMember,
  }) async {
    final remaining = req.remainingAmount;
    if (remaining > 0) {
      await recordTransaction(
        workspace: workspace,
        cycle: cycle,
        user: user,
        actorMember: actorMember,
        txType: 'CONTRIBUTION',
        title: req.title,
        notes: 'Thu quỹ theo mã ${req.referenceCode}',
        payerMemberId: req.memberId,
        fundId: req.fundId,
        paymentAccountId: paymentAccountId,
        originalAmount: remaining,
        originalCurrency: workspace.baseCurrency,
        exchangeRate: 1.0,
        baseAmount: remaining,
        splitMode: 'NONE',
        splits: const [],
      );
    }
    await _db
        .collection('workspaces')
        .doc(workspace.id)
        .collection('contribution_requests')
        .doc(req.id)
        .update({
      'paid_amount': req.paidAmount + remaining,
      'status': 'PAID',
    });
  }

  Future<void> createRecurringRule({
    required Workspace workspace,
    required User user,
    required WorkspaceMember actorMember,
    required String title,
    required String txType, // CONTRIBUTION | EXPENSE
    required int amount,
    required String fundId,
    required String paymentAccountId,
    required String payerMemberId,
    required String cadence, // WEEKLY | MONTHLY | QUARTERLY | PER_CYCLE
    int dayOfPeriod = 1,
  }) async {
    final now = DateTime.now().toUtc().toIso8601String();
    final ruleId = LedgerMath.generateId('rec');
    final rule = RecurringRule(
      id: ruleId,
      workspaceId: workspace.id,
      ruleKind: txType == 'CONTRIBUTION' ? 'CONTRIBUTION_CALL' : 'FIXED_EXPENSE',
      title: title.trim(),
      txType: txType,
      amount: amount,
      currency: workspace.baseCurrency,
      fundId: fundId,
      paymentAccountId: paymentAccountId,
      payerMemberId: payerMemberId,
      splitMode: txType == 'EXPENSE' ? 'EQUAL' : 'NONE',
      cadence: cadence,
      dayOfPeriod: dayOfPeriod,
      nextRunAt: now.substring(0, 10),
      lastRunAt: '',
      isActive: true,
      createdByMemberId: actorMember.id,
      createdAt: now,
    );
    await _db
        .collection('workspaces')
        .doc(workspace.id)
        .collection('recurring_rules')
        .doc(ruleId)
        .set(rule.toMap());
  }

  Future<void> toggleRecurringRule(String wsId, RecurringRule rule) async {
    await _db
        .collection('workspaces')
        .doc(wsId)
        .collection('recurring_rules')
        .doc(rule.id)
        .update({'is_active': !rule.isActive});
  }

  Future<void> runRecurringRuleNow({
    required Workspace workspace,
    required Cycle cycle,
    required RecurringRule rule,
    required List<WorkspaceMember> activeMembers,
    required User user,
    required WorkspaceMember actorMember,
  }) async {
    final now = DateTime.now().toUtc().toIso8601String();
    final splits = rule.txType == 'EXPENSE' && rule.splitMode != 'NONE'
        ? LedgerMath.calculateSplits(
            baseAmount: rule.amount,
            mode: rule.splitMode,
            payerMemberId: rule.payerMemberId,
            beneficiaries: activeMembers
                .map((m) => SplitBeneficiaryInput(
                      memberId: m.id,
                      weight: m.defaultWeight,
                    ))
                .toList(),
          ).splits
        : const <TransactionSplit>[];

    await recordTransaction(
      workspace: workspace,
      cycle: cycle,
      user: user,
      actorMember: actorMember,
      txType: rule.txType,
      title: rule.title,
      notes: 'Tạo tự động từ quy tắc định kỳ (${rule.cadence})',
      payerMemberId: rule.payerMemberId,
      fundId: rule.fundId,
      paymentAccountId: rule.paymentAccountId,
      originalAmount: rule.amount,
      originalCurrency: rule.currency,
      exchangeRate: 1.0,
      baseAmount: rule.amount,
      splitMode: rule.splitMode,
      splits: splits,
    );

    await _db
        .collection('workspaces')
        .doc(workspace.id)
        .collection('recurring_rules')
        .doc(rule.id)
        .update({'last_run_at': now});
  }

  /// Create or rotate a quick-join invite token (matching web QuickJoinQrModal).
  Future<WorkspaceInvite> createOrRotateWorkspaceInvite({
    required Workspace workspace,
    required WorkspaceMember actorMember,
    required int memberCount,
    String defaultRole = 'MEMBER',
  }) async {
    final now = DateTime.now().toUtc().toIso8601String();
    final token = LedgerMath.generateToken(16);
    final invite = WorkspaceInvite(
      joinToken: token,
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      workspaceMode: workspace.mode,
      baseCurrency: workspace.baseCurrency,
      defaultRole: defaultRole,
      inviterName: actorMember.displayName,
      memberCount: memberCount < 1 ? 1 : memberCount,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    );
    await _db.collection('workspace_invites').doc(token).set(invite.toMap());
    await _db.collection('workspaces').doc(workspace.id).update({
      'join_token': token,
      'updated_at': now,
    });
    return invite;
  }

  Future<WorkspaceInvite?> getWorkspaceInvite(String joinToken) async {
    final clean = joinToken.trim();
    if (clean.length < 12) return null;
    final snap = await _db.collection('workspace_invites').doc(clean).get();
    if (!snap.exists || snap.data() == null) return null;
    return WorkspaceInvite.fromMap(snap.data()!);
  }

  Future<String> quickJoinWorkspaceByToken({
    required String joinToken,
    required User user,
    UserProfile? userProfile,
  }) async {
    final invite = await getWorkspaceInvite(joinToken);
    if (invite == null || !invite.isActive) {
      throw Exception('Mã mời không hợp lệ hoặc đã hết hạn.');
    }
    final now = DateTime.now().toUtc().toIso8601String();
    final wsRef = _db.collection('workspaces').doc(invite.workspaceId);
    final memId = 'mem_join_${user.uid}';
    final memRef = wsRef.collection('members').doc(memId);

    final batch = _db.batch();
    batch.update(wsRef, {
      'member_uids': FieldValue.arrayUnion([user.uid]),
      'updated_at': now,
    });
    batch.set(
      memRef,
      WorkspaceMember(
        id: memId,
        workspaceId: invite.workspaceId,
        userId: user.uid,
        displayName: userProfile?.displayName.isNotEmpty == true
            ? userProfile!.displayName
            : (user.displayName ?? user.email?.split('@').first ?? 'Thành viên'),
        memberKind: 'REAL',
        baseRole: invite.defaultRole,
        defaultWeight: 1.0,
        sponsoredByMemberId: '',
        subGroupId: '',
        claimToken: '',
        status: 'ACTIVE',
        mergedIntoMemberId: '',
        paymentBankBin: userProfile?.paymentBankBin ?? '',
        paymentAccountNo: userProfile?.paymentAccountNo ?? '',
        paymentAccountName: userProfile?.paymentAccountName ?? '',
        createdAt: now,
      ).toMap(),
    );
    await batch.commit();
    return invite.workspaceId;
  }
}


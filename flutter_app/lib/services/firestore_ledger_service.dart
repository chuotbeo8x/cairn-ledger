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
}

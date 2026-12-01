const String kSystemPoolId = 'SYSTEM_POOL';

class UserProfile {
  final String uid;
  final String email;
  final String displayName;
  final String preferredLang;
  final String paymentBankBin;
  final String paymentAccountNo;
  final String paymentAccountName;
  final String createdAt;
  final String updatedAt;

  const UserProfile({
    required this.uid,
    required this.email,
    required this.displayName,
    required this.preferredLang,
    this.paymentBankBin = '',
    this.paymentAccountNo = '',
    this.paymentAccountName = '',
    required this.createdAt,
    required this.updatedAt,
  });

  factory UserProfile.fromMap(Map<String, dynamic> map) => UserProfile(
        uid: (map['uid'] ?? '').toString(),
        email: (map['email'] ?? '').toString(),
        displayName: (map['display_name'] ?? '').toString(),
        preferredLang: (map['preferred_lang'] ?? 'vi').toString(),
        paymentBankBin: (map['payment_bank_bin'] ?? '').toString(),
        paymentAccountNo: (map['payment_account_no'] ?? '').toString(),
        paymentAccountName: (map['payment_account_name'] ?? '').toString(),
        createdAt: (map['created_at'] ?? '').toString(),
        updatedAt: (map['updated_at'] ?? '').toString(),
      );

  Map<String, dynamic> toMap() => {
        'uid': uid,
        'email': email,
        'display_name': displayName,
        'preferred_lang': preferredLang,
        if (paymentBankBin.isNotEmpty) 'payment_bank_bin': paymentBankBin,
        if (paymentAccountNo.isNotEmpty) 'payment_account_no': paymentAccountNo,
        if (paymentAccountName.isNotEmpty) 'payment_account_name': paymentAccountName,
        'created_at': createdAt,
        'updated_at': updatedAt,
      };
}

class Workspace {
  final String id;
  final String name;
  final String mode; // PERSONAL | GROUP | ORGANIZATION
  final String baseCurrency;
  final bool approvalRequired;
  final String defaultSettlementMode; // POOL_ONLY | P2P_ONLY | HYBRID
  final String defaultRolloverMode; // FULL_ROLLOVER | POOL_ONLY_ROLLOVER | PARTIAL_ROLLOVER
  final String ownerUid;
  final List<String> memberUids;
  final List<String> memberEmails;
  final Map<String, String> memberRoles;
  final int nextServerSeq;
  final String lastClaimedMemberId;
  final String joinToken;
  final bool archived;
  final String createdAt;
  final String updatedAt;

  const Workspace({
    required this.id,
    required this.name,
    required this.mode,
    required this.baseCurrency,
    required this.approvalRequired,
    required this.defaultSettlementMode,
    required this.defaultRolloverMode,
    required this.ownerUid,
    required this.memberUids,
    this.memberEmails = const [],
    this.memberRoles = const {},
    required this.nextServerSeq,
    required this.lastClaimedMemberId,
    this.joinToken = '',
    required this.archived,
    required this.createdAt,
    required this.updatedAt,
  });

  String roleForUid(String uid) {
    if (memberRoles.containsKey(uid)) return memberRoles[uid]!;
    if (ownerUid == uid) return 'OWNER';
    return 'MEMBER';
  }

  bool isAdminUid(String uid) {
    final role = roleForUid(uid);
    return role == 'OWNER' || role == 'ADMIN';
  }

  bool isApproverUid(String uid) {
    final role = roleForUid(uid);
    return role == 'OWNER' || role == 'ADMIN' || role == 'APPROVER';
  }

  factory Workspace.fromMap(Map<String, dynamic> map) {
    final rawRoles = map['member_roles'];
    final roles = <String, String>{};
    if (rawRoles is Map) {
      for (final e in rawRoles.entries) {
        roles[e.key.toString()] = e.value.toString();
      }
    }
    return Workspace(
      id: (map['id'] ?? '').toString(),
      name: (map['name'] ?? '').toString(),
      mode: (map['mode'] ?? 'GROUP').toString(),
      baseCurrency: (map['base_currency'] ?? 'VND').toString(),
      approvalRequired: map['approval_required'] == true,
      defaultSettlementMode:
          (map['default_settlement_mode'] ?? 'HYBRID').toString(),
      defaultRolloverMode:
          (map['default_rollover_mode'] ?? 'FULL_ROLLOVER').toString(),
      ownerUid: (map['owner_uid'] ?? '').toString(),
      memberUids: List<String>.from(map['member_uids'] ?? const []),
      memberEmails: List<String>.from(map['member_emails'] ?? const []),
      memberRoles: roles,
      nextServerSeq: (map['next_server_seq'] as num?)?.toInt() ?? 0,
      lastClaimedMemberId: (map['last_claimed_member_id'] ?? '').toString(),
      joinToken: (map['join_token'] ?? '').toString(),
      archived: map['archived'] == true,
      createdAt: (map['created_at'] ?? '').toString(),
      updatedAt: (map['updated_at'] ?? '').toString(),
    );
  }

  Map<String, dynamic> toMap() => {
        'id': id,
        'name': name,
        'mode': mode,
        'base_currency': baseCurrency,
        'approval_required': approvalRequired,
        'default_settlement_mode': defaultSettlementMode,
        'default_rollover_mode': defaultRolloverMode,
        'owner_uid': ownerUid,
        'member_uids': memberUids,
        if (memberEmails.isNotEmpty) 'member_emails': memberEmails,
        if (memberRoles.isNotEmpty) 'member_roles': memberRoles,
        'next_server_seq': nextServerSeq,
        'last_claimed_member_id': lastClaimedMemberId,
        if (joinToken.isNotEmpty) 'join_token': joinToken,
        'archived': archived,
        'created_at': createdAt,
        'updated_at': updatedAt,
      };
}

class WorkspaceMember {
  final String id;
  final String workspaceId;
  final String userId;
  final String displayName;
  final String memberKind; // REAL | VIRTUAL_INDIVIDUAL | VIRTUAL_GROUP
  final String baseRole; // OWNER | ADMIN | APPROVER | MEMBER | VIEWER
  final double defaultWeight;
  final String sponsoredByMemberId;
  final String subGroupId;
  final String claimToken;
  final String status; // ACTIVE | MERGED | ANONYMIZED | EXITED
  final String mergedIntoMemberId;
  final String paymentBankBin;
  final String paymentAccountNo;
  final String paymentAccountName;
  final String createdAt;

  const WorkspaceMember({
    required this.id,
    required this.workspaceId,
    required this.userId,
    required this.displayName,
    required this.memberKind,
    required this.baseRole,
    required this.defaultWeight,
    required this.sponsoredByMemberId,
    required this.subGroupId,
    required this.claimToken,
    required this.status,
    required this.mergedIntoMemberId,
    required this.paymentBankBin,
    required this.paymentAccountNo,
    required this.paymentAccountName,
    required this.createdAt,
  });

  factory WorkspaceMember.fromMap(Map<String, dynamic> map) => WorkspaceMember(
        id: (map['id'] ?? '').toString(),
        workspaceId: (map['workspace_id'] ?? '').toString(),
        userId: (map['user_id'] ?? '').toString(),
        displayName: (map['display_name'] ?? '').toString(),
        memberKind: (map['member_kind'] ?? 'REAL').toString(),
        baseRole: (map['base_role'] ?? 'MEMBER').toString(),
        defaultWeight: (map['default_weight'] as num?)?.toDouble() ?? 1.0,
        sponsoredByMemberId: (map['sponsored_by_member_id'] ?? '').toString(),
        subGroupId: (map['sub_group_id'] ?? '').toString(),
        claimToken: (map['claim_token'] ?? '').toString(),
        status: (map['status'] ?? 'ACTIVE').toString(),
        mergedIntoMemberId: (map['merged_into_member_id'] ?? '').toString(),
        paymentBankBin: (map['payment_bank_bin'] ?? '').toString(),
        paymentAccountNo: (map['payment_account_no'] ?? '').toString(),
        paymentAccountName: (map['payment_account_name'] ?? '').toString(),
        createdAt: (map['created_at'] ?? '').toString(),
      );

  Map<String, dynamic> toMap() => {
        'id': id,
        'workspace_id': workspaceId,
        'user_id': userId,
        'display_name': displayName,
        'member_kind': memberKind,
        'base_role': baseRole,
        'default_weight': defaultWeight,
        'sponsored_by_member_id': sponsoredByMemberId,
        'sub_group_id': subGroupId,
        'claim_token': claimToken,
        'status': status,
        'merged_into_member_id': mergedIntoMemberId,
        'payment_bank_bin': paymentBankBin,
        'payment_account_no': paymentAccountNo,
        'payment_account_name': paymentAccountName,
        'created_at': createdAt,
      };
}

class Fund {
  final String id;
  final String workspaceId;
  final String name;
  final String code;
  final int budgetCap;
  final String subGroupId;
  final bool isActive;
  final String createdAt;

  const Fund({
    required this.id,
    required this.workspaceId,
    required this.name,
    required this.code,
    required this.budgetCap,
    required this.subGroupId,
    required this.isActive,
    required this.createdAt,
  });

  factory Fund.fromMap(Map<String, dynamic> map) => Fund(
        id: (map['id'] ?? '').toString(),
        workspaceId: (map['workspace_id'] ?? '').toString(),
        name: (map['name'] ?? '').toString(),
        code: (map['code'] ?? '').toString(),
        budgetCap: (map['budget_cap'] as num?)?.toInt() ?? 0,
        subGroupId: (map['sub_group_id'] ?? '').toString(),
        isActive: map['is_active'] != false,
        createdAt: (map['created_at'] ?? '').toString(),
      );

  Map<String, dynamic> toMap() => {
        'id': id,
        'workspace_id': workspaceId,
        'name': name,
        'code': code,
        'budget_cap': budgetCap,
        'sub_group_id': subGroupId,
        'is_active': isActive,
        'created_at': createdAt,
      };
}

class PaymentAccount {
  final String id;
  final String workspaceId;
  final String name;
  final String accountType; // CASH | BANK | EWALLET
  final String bankBin;
  final String bankName;
  final String accountNumber;
  final String accountHolder;
  final int openingBalance;
  final String currency;
  final String createdAt;

  const PaymentAccount({
    required this.id,
    required this.workspaceId,
    required this.name,
    required this.accountType,
    required this.bankBin,
    required this.bankName,
    required this.accountNumber,
    required this.accountHolder,
    required this.openingBalance,
    required this.currency,
    required this.createdAt,
  });

  factory PaymentAccount.fromMap(Map<String, dynamic> map) => PaymentAccount(
        id: (map['id'] ?? '').toString(),
        workspaceId: (map['workspace_id'] ?? '').toString(),
        name: (map['name'] ?? '').toString(),
        accountType: (map['account_type'] ?? 'BANK').toString(),
        bankBin: (map['bank_bin'] ?? '').toString(),
        bankName: (map['bank_name'] ?? '').toString(),
        accountNumber: (map['account_number'] ?? '').toString(),
        accountHolder: (map['account_holder'] ?? '').toString(),
        openingBalance: (map['opening_balance'] as num?)?.toInt() ?? 0,
        currency: (map['currency'] ?? 'VND').toString(),
        createdAt: (map['created_at'] ?? '').toString(),
      );

  Map<String, dynamic> toMap() => {
        'id': id,
        'workspace_id': workspaceId,
        'name': name,
        'account_type': accountType,
        'bank_bin': bankBin,
        'bank_name': bankName,
        'account_number': accountNumber,
        'account_holder': accountHolder,
        'opening_balance': openingBalance,
        'currency': currency,
        'created_at': createdAt,
      };
}

class CycleSummarySnapshot {
  final int totalContributions;
  final int totalExpenses;
  final int poolBalance;
  final int approvedTxCount;
  final int pendingTxCount;
  final String computedAt;

  const CycleSummarySnapshot({
    required this.totalContributions,
    required this.totalExpenses,
    required this.poolBalance,
    required this.approvedTxCount,
    required this.pendingTxCount,
    required this.computedAt,
  });

  factory CycleSummarySnapshot.fromMap(Map<String, dynamic> map) =>
      CycleSummarySnapshot(
        totalContributions: (map['total_contributions'] as num?)?.toInt() ?? 0,
        totalExpenses: (map['total_expenses'] as num?)?.toInt() ?? 0,
        poolBalance: (map['pool_balance'] as num?)?.toInt() ?? 0,
        approvedTxCount: (map['approved_tx_count'] as num?)?.toInt() ?? 0,
        pendingTxCount: (map['pending_tx_count'] as num?)?.toInt() ?? 0,
        computedAt: (map['computed_at'] ?? '').toString(),
      );

  Map<String, dynamic> toMap() => {
        'total_contributions': totalContributions,
        'total_expenses': totalExpenses,
        'pool_balance': poolBalance,
        'approved_tx_count': approvedTxCount,
        'pending_tx_count': pendingTxCount,
        'computed_at': computedAt,
      };
}

class Cycle {
  final String id;
  final String workspaceId;
  final String name;
  final String code;
  final String status; // OPEN | SETTLING | CLOSED
  final String settlementMode;
  final String rolloverMode;
  final String publicToken;
  final bool privacyMasked;
  final int openingPoolBalance;
  final String sourceCycleId;
  final String startDate;
  final String endDate;
  final String closedAt;
  final CycleSummarySnapshot? closedSummary;
  final String createdAt;

  const Cycle({
    required this.id,
    required this.workspaceId,
    required this.name,
    required this.code,
    required this.status,
    required this.settlementMode,
    required this.rolloverMode,
    required this.publicToken,
    required this.privacyMasked,
    required this.openingPoolBalance,
    required this.sourceCycleId,
    required this.startDate,
    required this.endDate,
    required this.closedAt,
    this.closedSummary,
    required this.createdAt,
  });

  factory Cycle.fromMap(Map<String, dynamic> map) => Cycle(
        id: (map['id'] ?? '').toString(),
        workspaceId: (map['workspace_id'] ?? '').toString(),
        name: (map['name'] ?? '').toString(),
        code: (map['code'] ?? '').toString(),
        status: (map['status'] ?? 'OPEN').toString(),
        settlementMode: (map['settlement_mode'] ?? 'HYBRID').toString(),
        rolloverMode: (map['rollover_mode'] ?? 'FULL_ROLLOVER').toString(),
        publicToken: (map['public_token'] ?? '').toString(),
        privacyMasked: map['privacy_masked'] == true,
        openingPoolBalance: (map['opening_pool_balance'] as num?)?.toInt() ?? 0,
        sourceCycleId: (map['source_cycle_id'] ?? '').toString(),
        startDate: (map['start_date'] ?? '').toString(),
        endDate: (map['end_date'] ?? '').toString(),
        closedAt: (map['closed_at'] ?? '').toString(),
        closedSummary: map['closed_summary'] is Map
            ? CycleSummarySnapshot.fromMap(
                Map<String, dynamic>.from(map['closed_summary'] as Map))
            : null,
        createdAt: (map['created_at'] ?? '').toString(),
      );

  Map<String, dynamic> toMap() => {
        'id': id,
        'workspace_id': workspaceId,
        'name': name,
        'code': code,
        'status': status,
        'settlement_mode': settlementMode,
        'rollover_mode': rolloverMode,
        'public_token': publicToken,
        'privacy_masked': privacyMasked,
        'opening_pool_balance': openingPoolBalance,
        'source_cycle_id': sourceCycleId,
        'start_date': startDate,
        'end_date': endDate,
        'closed_at': closedAt,
        if (closedSummary != null) 'closed_summary': closedSummary!.toMap(),
        'created_at': createdAt,
      };
}

class TransactionSplit {
  final String memberId;
  final double weight;
  final int amount;

  const TransactionSplit({
    required this.memberId,
    required this.weight,
    required this.amount,
  });

  TransactionSplit copyWith({String? memberId, double? weight, int? amount}) =>
      TransactionSplit(
        memberId: memberId ?? this.memberId,
        weight: weight ?? this.weight,
        amount: amount ?? this.amount,
      );

  factory TransactionSplit.fromMap(Map<String, dynamic> map) =>
      TransactionSplit(
        memberId: (map['member_id'] ?? '').toString(),
        weight: (map['weight'] as num?)?.toDouble() ?? 1.0,
        amount: (map['amount'] as num?)?.toInt() ?? 0,
      );

  Map<String, dynamic> toMap() => {
        'member_id': memberId,
        'weight': weight,
        'amount': amount,
      };
}

class LedgerTransaction {
  final String id;
  final String workspaceId;
  final String cycleId;
  final int serverSeq;
  final String txType; // CONTRIBUTION | EXPENSE | ADVANCE | SETTLE_ADVANCE | REFUND | TRANSFER
  final String status; // PENDING | APPROVED | REJECTED
  final String title;
  final String notes;
  final String payerMemberId;
  final String fundId;
  final String toFundId;
  final String paymentAccountId;
  final String toPaymentAccountId;
  final int originalAmount;
  final String originalCurrency;
  final double exchangeRate;
  final int baseAmount;
  final String splitMode; // EQUAL | EXACT_AMOUNT | PERCENTAGE | WEIGHTED | NONE
  final List<TransactionSplit> splits;
  final String parentTransactionId;
  final String transferTag;
  final String eInvoiceTaxCode;
  final String eInvoiceNumber;
  final String receiptFilename;
  final String createdByUid;
  final String createdByMemberId;
  final String approvedByMemberId;
  final String occurredAt;
  final String createdAt;
  final String updatedAt;

  const LedgerTransaction({
    required this.id,
    required this.workspaceId,
    required this.cycleId,
    required this.serverSeq,
    required this.txType,
    required this.status,
    required this.title,
    required this.notes,
    required this.payerMemberId,
    required this.fundId,
    required this.toFundId,
    required this.paymentAccountId,
    required this.toPaymentAccountId,
    required this.originalAmount,
    required this.originalCurrency,
    required this.exchangeRate,
    required this.baseAmount,
    required this.splitMode,
    required this.splits,
    required this.parentTransactionId,
    required this.transferTag,
    required this.eInvoiceTaxCode,
    required this.eInvoiceNumber,
    required this.receiptFilename,
    required this.createdByUid,
    required this.createdByMemberId,
    required this.approvedByMemberId,
    required this.occurredAt,
    required this.createdAt,
    required this.updatedAt,
  });

  factory LedgerTransaction.fromMap(Map<String, dynamic> map) {
    final rawSplits = (map['splits'] as List?) ?? const [];
    return LedgerTransaction(
      id: (map['id'] ?? '').toString(),
      workspaceId: (map['workspace_id'] ?? '').toString(),
      cycleId: (map['cycle_id'] ?? '').toString(),
      serverSeq: (map['server_seq'] as num?)?.toInt() ?? 0,
      txType: (map['tx_type'] ?? 'EXPENSE').toString(),
      status: (map['status'] ?? 'APPROVED').toString(),
      title: (map['title'] ?? '').toString(),
      notes: (map['notes'] ?? '').toString(),
      payerMemberId: (map['payer_member_id'] ?? kSystemPoolId).toString(),
      fundId: (map['fund_id'] ?? '').toString(),
      toFundId: (map['to_fund_id'] ?? '').toString(),
      paymentAccountId: (map['payment_account_id'] ?? '').toString(),
      toPaymentAccountId: (map['to_payment_account_id'] ?? '').toString(),
      originalAmount: (map['original_amount'] as num?)?.toInt() ?? 0,
      originalCurrency: (map['original_currency'] ?? 'VND').toString(),
      exchangeRate: (map['exchange_rate'] as num?)?.toDouble() ?? 1.0,
      baseAmount: (map['base_amount'] as num?)?.toInt() ?? 0,
      splitMode: (map['split_mode'] ?? 'NONE').toString(),
      splits: rawSplits
          .whereType<Map>()
          .map((e) => TransactionSplit.fromMap(Map<String, dynamic>.from(e)))
          .toList(),
      parentTransactionId: (map['parent_transaction_id'] ?? '').toString(),
      transferTag: (map['transfer_tag'] ?? '').toString(),
      eInvoiceTaxCode: (map['e_invoice_tax_code'] ?? '').toString(),
      eInvoiceNumber: (map['e_invoice_number'] ?? '').toString(),
      receiptFilename: (map['receipt_filename'] ?? '').toString(),
      createdByUid: (map['created_by_uid'] ?? '').toString(),
      createdByMemberId: (map['created_by_member_id'] ?? '').toString(),
      approvedByMemberId: (map['approved_by_member_id'] ?? '').toString(),
      occurredAt: (map['occurred_at'] ?? '').toString(),
      createdAt: (map['created_at'] ?? '').toString(),
      updatedAt: (map['updated_at'] ?? '').toString(),
    );
  }

  Map<String, dynamic> toMap() => {
        'id': id,
        'workspace_id': workspaceId,
        'cycle_id': cycleId,
        'server_seq': serverSeq,
        'tx_type': txType,
        'status': status,
        'title': title,
        'notes': notes,
        'payer_member_id': payerMemberId,
        'fund_id': fundId,
        'to_fund_id': toFundId,
        'payment_account_id': paymentAccountId,
        'to_payment_account_id': toPaymentAccountId,
        'original_amount': originalAmount,
        'original_currency': originalCurrency,
        'exchange_rate': exchangeRate,
        'base_amount': baseAmount,
        'split_mode': splitMode,
        'splits': splits.map((s) => s.toMap()).toList(),
        'parent_transaction_id': parentTransactionId,
        'transfer_tag': transferTag,
        'e_invoice_tax_code': eInvoiceTaxCode,
        'e_invoice_number': eInvoiceNumber,
        'receipt_filename': receiptFilename,
        'created_by_uid': createdByUid,
        'created_by_member_id': createdByMemberId,
        'approved_by_member_id': approvedByMemberId,
        'occurred_at': occurredAt,
        'created_at': createdAt,
        'updated_at': updatedAt,
      };
}

class AuditLog {
  final String id;
  final String workspaceId;
  final String actorUid;
  final String actorMemberId;
  final String actorName;
  final String action;
  final String entityType;
  final String entityId;
  final String oldSummary;
  final String newSummary;
  final String createdAt;

  const AuditLog({
    required this.id,
    required this.workspaceId,
    required this.actorUid,
    required this.actorMemberId,
    required this.actorName,
    required this.action,
    required this.entityType,
    required this.entityId,
    required this.oldSummary,
    required this.newSummary,
    required this.createdAt,
  });

  factory AuditLog.fromMap(Map<String, dynamic> map) => AuditLog(
        id: (map['id'] ?? '').toString(),
        workspaceId: (map['workspace_id'] ?? '').toString(),
        actorUid: (map['actor_uid'] ?? '').toString(),
        actorMemberId: (map['actor_member_id'] ?? '').toString(),
        actorName: (map['actor_name'] ?? '').toString(),
        action: (map['action'] ?? '').toString(),
        entityType: (map['entity_type'] ?? '').toString(),
        entityId: (map['entity_id'] ?? '').toString(),
        oldSummary: (map['old_summary'] ?? '').toString(),
        newSummary: (map['new_summary'] ?? '').toString(),
        createdAt: (map['created_at'] ?? '').toString(),
      );

  Map<String, dynamic> toMap() => {
        'id': id,
        'workspace_id': workspaceId,
        'actor_uid': actorUid,
        'actor_member_id': actorMemberId,
        'actor_name': actorName,
        'action': action,
        'entity_type': entityType,
        'entity_id': entityId,
        'old_summary': oldSummary,
        'new_summary': newSummary,
        'created_at': createdAt,
      };
}

class WorkspaceInvite {
  final String joinToken;
  final String workspaceId;
  final String workspaceName;
  final String workspaceMode;
  final String baseCurrency;
  final String defaultRole; // MEMBER | VIEWER
  final String inviterName;
  final int memberCount;
  final bool isActive;
  final String createdAt;
  final String updatedAt;

  const WorkspaceInvite({
    required this.joinToken,
    required this.workspaceId,
    required this.workspaceName,
    required this.workspaceMode,
    required this.baseCurrency,
    required this.defaultRole,
    required this.inviterName,
    required this.memberCount,
    required this.isActive,
    required this.createdAt,
    required this.updatedAt,
  });

  factory WorkspaceInvite.fromMap(Map<String, dynamic> map) => WorkspaceInvite(
        joinToken: (map['join_token'] ?? '').toString(),
        workspaceId: (map['workspace_id'] ?? '').toString(),
        workspaceName: (map['workspace_name'] ?? '').toString(),
        workspaceMode: (map['workspace_mode'] ?? 'GROUP').toString(),
        baseCurrency: (map['base_currency'] ?? 'VND').toString(),
        defaultRole: (map['default_role'] ?? 'MEMBER').toString(),
        inviterName: (map['inviter_name'] ?? '').toString(),
        memberCount: (map['member_count'] as num?)?.toInt() ?? 1,
        isActive: map['is_active'] != false,
        createdAt: (map['created_at'] ?? '').toString(),
        updatedAt: (map['updated_at'] ?? '').toString(),
      );

  Map<String, dynamic> toMap() => {
        'join_token': joinToken,
        'workspace_id': workspaceId,
        'workspace_name': workspaceName,
        'workspace_mode': workspaceMode,
        'base_currency': baseCurrency,
        'default_role': defaultRole,
        'inviter_name': inviterName,
        'member_count': memberCount,
        'is_active': isActive,
        'created_at': createdAt,
        'updated_at': updatedAt,
      };
}

class ContributionRequest {
  final String id;
  final String workspaceId;
  final String cycleId;
  final String memberId;
  final String fundId;
  final String kind; // FIXED_QUOTA | VOLUNTARY | TOP_UP
  final String title;
  final String referenceCode;
  final int expectedAmount;
  final int paidAmount;
  final int prepaidCreditApplied;
  final int openingDebtAdded;
  final String status; // UNPAID | PARTIAL | VERIFYING | PAID
  final String dueDate;
  final String createdAt;

  const ContributionRequest({
    required this.id,
    required this.workspaceId,
    required this.cycleId,
    required this.memberId,
    required this.fundId,
    required this.kind,
    required this.title,
    required this.referenceCode,
    required this.expectedAmount,
    required this.paidAmount,
    required this.prepaidCreditApplied,
    required this.openingDebtAdded,
    required this.status,
    required this.dueDate,
    required this.createdAt,
  });

  int get remainingAmount {
    final rem = expectedAmount + openingDebtAdded - paidAmount - prepaidCreditApplied;
    return rem > 0 ? rem : 0;
  }

  factory ContributionRequest.fromMap(Map<String, dynamic> map) =>
      ContributionRequest(
        id: (map['id'] ?? '').toString(),
        workspaceId: (map['workspace_id'] ?? '').toString(),
        cycleId: (map['cycle_id'] ?? '').toString(),
        memberId: (map['member_id'] ?? '').toString(),
        fundId: (map['fund_id'] ?? '').toString(),
        kind: (map['kind'] ?? 'FIXED_QUOTA').toString(),
        title: (map['title'] ?? '').toString(),
        referenceCode: (map['reference_code'] ?? '').toString(),
        expectedAmount: (map['expected_amount'] as num?)?.toInt() ?? 0,
        paidAmount: (map['paid_amount'] as num?)?.toInt() ?? 0,
        prepaidCreditApplied:
            (map['prepaid_credit_applied'] as num?)?.toInt() ?? 0,
        openingDebtAdded: (map['opening_debt_added'] as num?)?.toInt() ?? 0,
        status: (map['status'] ?? 'UNPAID').toString(),
        dueDate: (map['due_date'] ?? '').toString(),
        createdAt: (map['created_at'] ?? '').toString(),
      );

  Map<String, dynamic> toMap() => {
        'id': id,
        'workspace_id': workspaceId,
        'cycle_id': cycleId,
        'member_id': memberId,
        'fund_id': fundId,
        'kind': kind,
        'title': title,
        'reference_code': referenceCode,
        'expected_amount': expectedAmount,
        'paid_amount': paidAmount,
        'prepaid_credit_applied': prepaidCreditApplied,
        'opening_debt_added': openingDebtAdded,
        'status': status,
        'due_date': dueDate,
        'created_at': createdAt,
      };
}

class RecurringRule {
  final String id;
  final String workspaceId;
  final String ruleKind; // CONTRIBUTION_CALL | FIXED_EXPENSE
  final String title;
  final String txType; // CONTRIBUTION | EXPENSE
  final int amount;
  final String currency;
  final String fundId;
  final String paymentAccountId;
  final String payerMemberId;
  final String splitMode; // EQUAL | WEIGHTED | NONE
  final String cadence; // WEEKLY | MONTHLY | QUARTERLY | PER_CYCLE
  final int dayOfPeriod;
  final String nextRunAt;
  final String lastRunAt;
  final bool isActive;
  final String createdByMemberId;
  final String createdAt;

  const RecurringRule({
    required this.id,
    required this.workspaceId,
    required this.ruleKind,
    required this.title,
    required this.txType,
    required this.amount,
    required this.currency,
    required this.fundId,
    required this.paymentAccountId,
    required this.payerMemberId,
    required this.splitMode,
    required this.cadence,
    required this.dayOfPeriod,
    required this.nextRunAt,
    required this.lastRunAt,
    required this.isActive,
    required this.createdByMemberId,
    required this.createdAt,
  });

  factory RecurringRule.fromMap(Map<String, dynamic> map) => RecurringRule(
        id: (map['id'] ?? '').toString(),
        workspaceId: (map['workspace_id'] ?? '').toString(),
        ruleKind: (map['rule_kind'] ?? 'FIXED_EXPENSE').toString(),
        title: (map['title'] ?? '').toString(),
        txType: (map['tx_type'] ?? 'EXPENSE').toString(),
        amount: (map['amount'] as num?)?.toInt() ?? 0,
        currency: (map['currency'] ?? 'VND').toString(),
        fundId: (map['fund_id'] ?? '').toString(),
        paymentAccountId: (map['payment_account_id'] ?? '').toString(),
        payerMemberId: (map['payer_member_id'] ?? kSystemPoolId).toString(),
        splitMode: (map['split_mode'] ?? 'EQUAL').toString(),
        cadence: (map['cadence'] ?? 'MONTHLY').toString(),
        dayOfPeriod: (map['day_of_period'] as num?)?.toInt() ?? 1,
        nextRunAt: (map['next_run_at'] ?? '').toString(),
        lastRunAt: (map['last_run_at'] ?? '').toString(),
        isActive: map['is_active'] != false,
        createdByMemberId: (map['created_by_member_id'] ?? '').toString(),
        createdAt: (map['created_at'] ?? '').toString(),
      );

  Map<String, dynamic> toMap() => {
        'id': id,
        'workspace_id': workspaceId,
        'rule_kind': ruleKind,
        'title': title,
        'tx_type': txType,
        'amount': amount,
        'currency': currency,
        'fund_id': fundId,
        'payment_account_id': paymentAccountId,
        'payer_member_id': payerMemberId,
        'split_mode': splitMode,
        'cadence': cadence,
        'day_of_period': dayOfPeriod,
        'next_run_at': nextRunAt,
        'last_run_at': lastRunAt,
        'is_active': isActive,
        'created_by_member_id': createdByMemberId,
        'created_at': createdAt,
      };
}

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../core/ledger_math.dart';
import '../models/ledger_models.dart';
import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';

Future<void> showTransactionComposerSheet(BuildContext context) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: Colors.white,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
    ),
    builder: (_) => const TransactionComposerSheet(),
  );
}

class TransactionComposerSheet extends StatefulWidget {
  const TransactionComposerSheet({super.key});

  @override
  State<TransactionComposerSheet> createState() =>
      _TransactionComposerSheetState();
}

class _TransactionComposerSheetState extends State<TransactionComposerSheet> {
  final _titleCtrl = TextEditingController();
  final _amountCtrl = TextEditingController();
  final _notesCtrl = TextEditingController();

  String _txType = 'EXPENSE';
  String _splitMode = 'EQUAL';
  String _payerId = kSystemPoolId;
  String _fundId = '';
  String _accountId = '';
  bool _saving = false;

  final Set<String> _selectedMembers = {};
  final Map<String, TextEditingController> _weightCtrls = {};
  final Map<String, TextEditingController> _exactCtrls = {};
  final Map<String, TextEditingController> _pctCtrls = {};

  @override
  void initState() {
    super.initState();
    final ctrl = context.read<AppController>();
    final activeMembers =
        ctrl.members.where((m) => m.status == 'ACTIVE').toList();
    for (final m in activeMembers) {
      _selectedMembers.add(m.id);
      _weightCtrls[m.id] =
          TextEditingController(text: m.defaultWeight.toString());
      _exactCtrls[m.id] = TextEditingController(text: '0');
      final evenPct = activeMembers.isNotEmpty
          ? (100 / activeMembers.length).toStringAsFixed(1)
          : '100';
      _pctCtrls[m.id] = TextEditingController(text: evenPct);
    }
    if (ctrl.funds.isNotEmpty) _fundId = ctrl.funds.first.id;
    if (ctrl.accounts.isNotEmpty) _accountId = ctrl.accounts.first.id;
    if (ctrl.activeWorkspace?.mode == 'PERSONAL') {
      _splitMode = 'NONE';
    }
  }

  @override
  void dispose() {
    _titleCtrl.dispose();
    _amountCtrl.dispose();
    _notesCtrl.dispose();
    for (final c in _weightCtrls.values) {
      c.dispose();
    }
    for (final c in _exactCtrls.values) {
      c.dispose();
    }
    for (final c in _pctCtrls.values) {
      c.dispose();
    }
    super.dispose();
  }

  int get _parsedAmount =>
      int.tryParse(_amountCtrl.text.replaceAll(RegExp(r'[^0-9]'), '')) ?? 0;

  SplitCalculationResult _computeSplitPreview() {
    if (_txType != 'EXPENSE' || _splitMode == 'NONE') {
      return const SplitCalculationResult(splits: []);
    }
    final inputs = _selectedMembers.map((id) {
      return SplitBeneficiaryInput(
        memberId: id,
        weight: double.tryParse(_weightCtrls[id]?.text ?? '1') ?? 1.0,
        exactAmount: int.tryParse(
                (_exactCtrls[id]?.text ?? '0').replaceAll(RegExp(r'[^0-9]'), '')) ??
            0,
        percentage: double.tryParse(_pctCtrls[id]?.text ?? '0') ?? 0.0,
      );
    }).toList();

    return LedgerMath.calculateSplits(
      baseAmount: _parsedAmount,
      mode: _splitMode,
      payerMemberId: _payerId,
      beneficiaries: inputs,
    );
  }

  Future<void> _submit() async {
    final ctrl = context.read<AppController>();
    final ws = ctrl.activeWorkspace;
    final cycle = ctrl.activeCycle;
    final user = ctrl.user;
    final actor = ctrl.actorMember;
    if (ws == null || cycle == null || user == null || actor == null) return;

    final amount = _parsedAmount;
    if (_titleCtrl.text.trim().isEmpty || amount <= 0) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(ctrl.lang == 'vi'
              ? 'Vui lòng nhập nội dung và số tiền lớn hơn 0.'
              : 'Please enter a title and positive amount.'),
        ),
      );
      return;
    }

    final splitResult = _computeSplitPreview();
    if (splitResult.error != null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(splitResult.error!)),
      );
      return;
    }

    setState(() => _saving = true);
    try {
      await ctrl.service.recordTransaction(
        workspace: ws,
        cycle: cycle,
        user: user,
        actorMember: actor,
        txType: _txType,
        title: _titleCtrl.text.trim(),
        notes: _notesCtrl.text.trim(),
        payerMemberId: _txType == 'CONTRIBUTION'
            ? (_payerId == kSystemPoolId ? actor.id : _payerId)
            : _payerId,
        fundId: _fundId,
        paymentAccountId: _accountId,
        originalAmount: amount,
        originalCurrency: ws.baseCurrency,
        exchangeRate: 1.0,
        baseAmount: amount,
        splitMode: _txType == 'EXPENSE' ? _splitMode : 'NONE',
        splits: _txType == 'EXPENSE' ? splitResult.splits : const [],
      );
      if (ctrl.hapticFeedback) HapticFeedback.mediumImpact();
      if (mounted) Navigator.of(context).pop();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Lỗi: $e')));
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final ctrl = context.watch<AppController>();
    final isVi = ctrl.lang == 'vi';
    final activeMembers =
        ctrl.members.where((m) => m.status == 'ACTIVE').toList();
    final splitResult = _computeSplitPreview();

    return DraggableScrollableSheet(
      initialChildSize: 0.9,
      maxChildSize: 0.96,
      minChildSize: 0.6,
      expand: false,
      builder: (context, scrollController) => Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 12, 12, 8),
            child: Row(
              children: [
                Text(
                  isVi ? 'Ghi giao dịch mới' : 'Record Ledger Entry',
                  style: Theme.of(context).textTheme.titleMedium,
                ),
                const Spacer(),
                IconButton(
                  onPressed: () => Navigator.of(context).pop(),
                  icon: const Icon(Icons.close_rounded),
                ),
              ],
            ),
          ),
          const Divider(height: 1),
          Expanded(
            child: ListView(
              controller: scrollController,
              padding: const EdgeInsets.all(20),
              children: [
                // Transaction type chips
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    ('EXPENSE', isVi ? 'Chi tiêu' : 'Expense'),
                    ('CONTRIBUTION', isVi ? 'Đóng quỹ' : 'Contribution'),
                    ('ADVANCE', isVi ? 'Tạm ứng' : 'Advance'),
                  ].map((item) {
                    final selected = _txType == item.$1;
                    return ChoiceChip(
                      label: Text(item.$2),
                      selected: selected,
                      selectedColor: FundHubColors.brand,
                      labelStyle: TextStyle(
                        color:
                            selected ? Colors.white : FundHubColors.inkPrimary,
                        fontWeight: FontWeight.w600,
                      ),
                      onSelected: (_) {
                        setState(() {
                          _txType = item.$1;
                          if (_txType == 'CONTRIBUTION' &&
                              _payerId == kSystemPoolId &&
                              activeMembers.isNotEmpty) {
                            _payerId = activeMembers.first.id;
                          } else if (_txType == 'EXPENSE') {
                            _payerId = kSystemPoolId;
                          }
                        });
                      },
                    );
                  }).toList(),
                ),
                const SizedBox(height: 16),
                TextField(
                  controller: _amountCtrl,
                  keyboardType: TextInputType.number,
                  style: FundHubTheme.mono(
                    fontSize: 22,
                    fontWeight: FontWeight.w700,
                  ),
                  decoration: InputDecoration(
                    labelText: isVi ? 'Số tiền (VND)' : 'Amount',
                    hintText: '500000',
                    suffixText: ctrl.activeWorkspace?.baseCurrency ?? 'VND',
                  ),
                  onChanged: (_) => setState(() {}),
                ),
                const SizedBox(height: 14),
                TextField(
                  controller: _titleCtrl,
                  decoration: InputDecoration(
                    labelText: isVi ? 'Nội dung thu / chi' : 'Title',
                    hintText: isVi
                        ? 'VD: Ăn tối nhóm, đóng quỹ tháng...'
                        : 'e.g. Team dinner, monthly dues...',
                  ),
                ),
                const SizedBox(height: 14),
                DropdownButtonFormField<String>(
                  value: _payerId,
                  decoration: InputDecoration(
                    labelText: _txType == 'CONTRIBUTION'
                        ? (isVi ? 'Thành viên đóng' : 'Contributor')
                        : (isVi ? 'Nguồn / Người chi' : 'Payer'),
                  ),
                  items: [
                    if (_txType != 'CONTRIBUTION')
                      DropdownMenuItem(
                        value: kSystemPoolId,
                        child: Text(isVi ? 'Quỹ chung' : 'Shared Pool'),
                      ),
                    ...activeMembers.map(
                      (m) => DropdownMenuItem(
                        value: m.id,
                        child: Text(m.displayName),
                      ),
                    ),
                  ],
                  onChanged: (v) => setState(() => _payerId = v ?? kSystemPoolId),
                ),
                const SizedBox(height: 14),
                Row(
                  children: [
                    if (ctrl.funds.isNotEmpty)
                      Expanded(
                        child: DropdownButtonFormField<String>(
                          value: _fundId.isNotEmpty ? _fundId : ctrl.funds.first.id,
                          decoration: InputDecoration(
                            labelText: isVi ? 'Quỹ mục đích' : 'Fund',
                          ),
                          items: ctrl.funds
                              .map((f) => DropdownMenuItem(
                                    value: f.id,
                                    child: Text(f.name,
                                        overflow: TextOverflow.ellipsis),
                                  ))
                              .toList(),
                          onChanged: (v) => setState(() => _fundId = v ?? ''),
                        ),
                      ),
                    if (ctrl.funds.isNotEmpty && ctrl.accounts.isNotEmpty)
                      const SizedBox(width: 12),
                    if (ctrl.accounts.isNotEmpty)
                      Expanded(
                        child: DropdownButtonFormField<String>(
                          value: _accountId.isNotEmpty
                              ? _accountId
                              : ctrl.accounts.first.id,
                          decoration: InputDecoration(
                            labelText: isVi ? 'Tài khoản' : 'Account',
                          ),
                          items: ctrl.accounts
                              .map((a) => DropdownMenuItem(
                                    value: a.id,
                                    child: Text(a.name,
                                        overflow: TextOverflow.ellipsis),
                                  ))
                              .toList(),
                          onChanged: (v) => setState(() => _accountId = v ?? ''),
                        ),
                      ),
                  ],
                ),
                if (_txType == 'EXPENSE' && activeMembers.isNotEmpty) ...[
                  const SizedBox(height: 18),
                  Text(
                    isVi ? 'Cách chia tiền (Không lệch đồng lẻ)' : 'Penny-safe Split Mode',
                    style: const TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w700,
                      color: FundHubColors.inkPrimary,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: [
                      ('EQUAL', isVi ? 'Chia đều' : 'Equal'),
                      ('WEIGHTED', isVi ? 'Trọng số' : 'Weighted'),
                      ('PERCENTAGE', '%'),
                      ('EXACT_AMOUNT', isVi ? 'Nhập số cụ thể' : 'Exact'),
                      ('NONE', isVi ? 'Không chia' : 'None'),
                    ].map((opt) {
                      final active = _splitMode == opt.$1;
                      return ChoiceChip(
                        label: Text(opt.$2, style: const TextStyle(fontSize: 12)),
                        selected: active,
                        selectedColor: FundHubColors.brand,
                        labelStyle: TextStyle(
                          color: active ? Colors.white : FundHubColors.inkPrimary,
                        ),
                        onSelected: (_) => setState(() => _splitMode = opt.$1),
                      );
                    }).toList(),
                  ),
                  if (_splitMode != 'NONE') ...[
                    const SizedBox(height: 10),
                    ...activeMembers.map((m) {
                      final checked = _selectedMembers.contains(m.id);
                      final calc = splitResult.splits
                          .where((s) => s.memberId == m.id)
                          .firstOrNull;
                      return Container(
                        margin: const EdgeInsets.only(bottom: 8),
                        padding: const EdgeInsets.symmetric(
                            horizontal: 12, vertical: 8),
                        decoration: BoxDecoration(
                          color: FundHubColors.canvas,
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: FundHubColors.border),
                        ),
                        child: Row(
                          children: [
                            Checkbox(
                              value: checked,
                              activeColor: FundHubColors.brand,
                              onChanged: (v) {
                                setState(() {
                                  if (v == true) {
                                    _selectedMembers.add(m.id);
                                  } else {
                                    _selectedMembers.remove(m.id);
                                  }
                                });
                              },
                            ),
                            Expanded(
                              child: Text(
                                m.displayName,
                                style: const TextStyle(
                                  fontSize: 13,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                            if (checked && _splitMode == 'WEIGHTED')
                              SizedBox(
                                width: 64,
                                child: TextField(
                                  controller: _weightCtrls[m.id],
                                  keyboardType:
                                      const TextInputType.numberWithOptions(
                                          decimal: true),
                                  textAlign: TextAlign.right,
                                  decoration: const InputDecoration(
                                    isDense: true,
                                    contentPadding: EdgeInsets.symmetric(
                                        horizontal: 8, vertical: 8),
                                    suffixText: 'x',
                                  ),
                                  onChanged: (_) => setState(() {}),
                                ),
                              ),
                            if (checked && _splitMode == 'PERCENTAGE')
                              SizedBox(
                                width: 68,
                                child: TextField(
                                  controller: _pctCtrls[m.id],
                                  keyboardType:
                                      const TextInputType.numberWithOptions(
                                          decimal: true),
                                  textAlign: TextAlign.right,
                                  decoration: const InputDecoration(
                                    isDense: true,
                                    contentPadding: EdgeInsets.symmetric(
                                        horizontal: 8, vertical: 8),
                                    suffixText: '%',
                                  ),
                                  onChanged: (_) => setState(() {}),
                                ),
                              ),
                            if (checked && _splitMode == 'EXACT_AMOUNT')
                              SizedBox(
                                width: 100,
                                child: TextField(
                                  controller: _exactCtrls[m.id],
                                  keyboardType: TextInputType.number,
                                  textAlign: TextAlign.right,
                                  decoration: const InputDecoration(
                                    isDense: true,
                                    contentPadding: EdgeInsets.symmetric(
                                        horizontal: 8, vertical: 8),
                                  ),
                                  onChanged: (_) => setState(() {}),
                                ),
                              ),
                            const SizedBox(width: 10),
                            Text(
                              ctrl.fmtMoney(
                                calc?.amount ?? 0,
                                bypassPrivacy: true,
                              ),
                              style: FundHubTheme.mono(
                                fontSize: 12,
                                fontWeight: FontWeight.w700,
                                color: FundHubColors.brand,
                              ),
                            ),
                          ],
                        ),
                      );
                    }),
                    if (splitResult.error != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 4),
                        child: Text(
                          splitResult.error!,
                          style: const TextStyle(
                            fontSize: 12,
                            color: FundHubColors.crimson,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                  ],
                ],
                const SizedBox(height: 14),
                TextField(
                  controller: _notesCtrl,
                  maxLines: 2,
                  decoration: InputDecoration(
                    labelText: isVi ? 'Ghi chú (tùy chọn)' : 'Notes (optional)',
                  ),
                ),
                const SizedBox(height: 20),
                FilledButton(
                  onPressed: _saving ? null : _submit,
                  child: Text(
                    _saving
                        ? (isVi ? 'Đang ghi sổ...' : 'Recording...')
                        : (isVi ? 'Lưu vào sổ cái' : 'Save Ledger Entry'),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

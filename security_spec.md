# Security Specification — Cairn Ledger Firestore Rules (Phase 0 TDD)

## 1. Core Data Invariants
1. **Default-Deny Catch-All**: Unmatched paths deny all reads and writes.
2. **PII Isolation**: `/users/{userId}` is readable/writable ONLY by `request.auth.uid == userId` with `email_verified == true` (no hardcoded admin bypass).
3. **Workspace Membership & RBAC Master Gate**: All subcollections under `/workspaces/{workspaceId}` verify workspace membership (`owner_uid`, `member_uids <= 50`, or verified `member_emails`) and enforce role-based access control (`OWNER`, `ADMIN`, `APPROVER`, `MEMBER`, `VIEWER`) via `member_roles`. `VIEWER` is strictly read-only; administrative mutations and `public_cycles` publishing require `OWNER`/`ADMIN`.
4. **Database-Layer Immutability (`audit_logs`)**: `allow update, delete: if false;` — zero exceptions, enforcing strict append-only audit logs at the database engine.
5. **Database-Layer Immutability (`transactions` & `CLOSED` cycles)**: `allow delete: if false;`. New transactions cannot be created inside `CLOSED` cycles. Updates are strictly forbidden once `existing().status == 'APPROVED'` or `'REJECTED'`. Approval/rejection requires `OWNER`/`ADMIN`/`APPROVER` and enforces Maker-Checker (`created_by_uid != request.auth.uid`) in multi-user `ORGANIZATION` workspaces, keeping financial terms completely immutable.
6. **Single-Use Secret Self-Claim**: Virtual member self-claim requires explicit proof of `existing().claim_token` via `claimed_with_token`, immediately clears `claim_token` on claim, forbids removing existing `member_uids`, and never publishes plaintext `claim_token` into `/public_cycles/{publicToken}` (only SHA-256 `claim_token_hash` is published).
7. **E-Invoice Uniqueness**: `/workspaces/{workspaceId}/einvoice_index/{einvoiceKey}` allows `create` only (never `update` or `delete`), preventing duplicate `(vendor_tax_code, invoice_number)` claims.
8. **Tokenized Public View Anti-Enumeration**: `/public_cycles/{publicToken}` and `/public_bundle_hashes/{sha256Hash}` strictly forbid `allow list` and allow `get` only by exact validated token ID.

## 2. The "Dirty Dozen+" Attack Payloads (Expected: PERMISSION_DENIED)
1. **Audit Log Tamper (UPDATE)**: Authenticated workspace owner attempts `updateDoc(audit_logs/log1, { action: 'EDITED' })` -> DENIED.
2. **Audit Log Deletion (DELETE)**: Authenticated workspace owner attempts `deleteDoc(audit_logs/log1)` -> DENIED.
3. **Approved Transaction Amount Tamper**: Owner attempts `updateDoc(transactions/tx1, { base_amount: 1 })` where `existing.status == 'APPROVED'` -> DENIED.
4. **Approved Transaction Hard Delete**: Owner attempts `deleteDoc(transactions/tx1)` -> DENIED.
5. **Shadow Field Injection**: Member attempts `create` on `transactions` with extra ghost key `isAdminOverride: true` -> DENIED by `hasOnly`.
6. **ID Poisoning**: Attacker writes document with 2KB ID containing invalid characters -> DENIED by `isValidId()`.
7. **Unverified Email Spoof**: Caller with `email_verified: false` attempts workspace creation -> DENIED.
8. **Cross-Workspace Read**: Signed-in user not in `member_uids` attempts `get` on another workspace's `transactions` -> DENIED by Master Gate.
9. **PII Blanket Read**: Signed-in user B attempts `get` on `/users/userA` -> DENIED.
10. **Public Token Scraping**: Unauthenticated user attempts `list` on `/public_cycles` -> DENIED (`allow list: if false`).
11. **Member Array Overflow (DoW)**: Attacker creates workspace with 51+ `member_uids` -> DENIED by `member_uids.size() <= 50`.
12. **Owner Spoofing**: Attacker creates workspace setting `owner_uid` to another user's UID -> DENIED (`incoming().owner_uid == request.auth.uid`).
13. **Viewer Privilege Escalation / Write**: User with `VIEWER` role attempts any `create`/`update`/`delete` on transactions, settings, or `public_cycles` -> DENIED.
14. **Self-Claim Without Secret Token**: Signed-in non-member attempts to claim a virtual member without supplying matching `claimed_with_token` -> DENIED.
15. **Closed-Cycle Backdating**: Member attempts to create a transaction targeting a `CLOSED` cycle -> DENIED.
16. **Maker-Checker Bypass**: Creator of a `PENDING` transaction in a multi-user `ORGANIZATION` workspace attempts to self-approve -> DENIED.

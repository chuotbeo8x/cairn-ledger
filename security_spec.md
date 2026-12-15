# Security Specification — Cairn Ledger Firestore Rules (Phase 0 TDD)

## 1. Core Data Invariants
1. **Default-Deny Catch-All**: Unmatched paths deny all reads and writes.
2. **PII Isolation**: `/users/{userId}` is readable/writable ONLY by `request.auth.uid == userId` with `email_verified == true` (no hardcoded admin bypass).
3. **Workspace Membership & RBAC Master Gate**: All subcollections under `/workspaces/{workspaceId}` verify workspace membership (`owner_uid`, `member_uids <= 50`, or verified `member_emails`) and enforce role-based access control (`OWNER`, `ADMIN`, `APPROVER`, `MEMBER`, `VIEWER`) via `member_roles` with a least-privilege `VIEWER` fallback. `VIEWER` is strictly read-only; administrative mutations, settlement/contribution payment confirmations, and `public_cycles` publishing require `OWNER`/`ADMIN`. Email auto-linking (Action 1c) and self-claim (Action 3) strictly isolate `member_roles` and `member_uids` diffs to `request.auth.uid` only.
4. **Database-Layer Immutability (`audit_logs`)**: `allow update, delete: if false;` — zero exceptions, enforcing strict append-only audit logs at the database engine.
5. **Database-Layer Immutability (`transactions` & `CLOSED` cycles)**: `allow delete: if false;`. New transactions cannot be created inside `CLOSED` cycles, and `PENDING` transactions inside `CLOSED` cycles cannot be modified or approved. Updates are strictly forbidden once `existing().status == 'APPROVED'` or `'REJECTED'`. When `approval_required == true`, non-admin writers must submit all transaction types (including `CONTRIBUTION` and `TRANSFER`) as `PENDING`. Approval/rejection requires `OWNER`/`ADMIN`/`APPROVER` and enforces Maker-Checker (`created_by_uid != request.auth.uid`) in multi-user `ORGANIZATION` workspaces, keeping financial terms completely immutable.
6. **Single-Use Secret Self-Claim (Admin-Isolated `member_secrets`)**: Virtual member `claim_token` secrets are stored exclusively in `/workspaces/{workspaceId}/member_secrets/{memberId}` (readable/writable ONLY by `OWNER`/`ADMIN`, never exposed on `members`). Self-claim requires explicit proof via `claimed_with_token` by an active non-member, atomically deletes `member_secrets/{memberId}`, syncs `member_roles[uid]` (capped at `MEMBER`/`VIEWER`), forbids removing existing `member_uids`, and never publishes plaintext `claim_token` or `owner_uid` into `/public_cycles/{publicToken}` (only SHA-256 `claim_token_hash` is published).
7. **E-Invoice Uniqueness**: `/workspaces/{workspaceId}/einvoice_index/{einvoiceKey}` allows `create` only (never `update` or `delete`), preventing duplicate `(vendor_tax_code, invoice_number)` claims.
8. **Tokenized Public View Anti-Enumeration**: `/public_cycles/{publicToken}` and `/public_bundle_hashes/{sha256Hash}` strictly forbid `allow list` and allow `get` only by exact validated token ID. Updating or deleting `public_cycles` enforces `owner_uid` immutability.
9. **Atomic Backup Restore Draft Lifecycle (`restoring: true`)**: Owners may delete temporary draft workspaces and their subcollections ONLY while `restoring == true`. Active workspaces (`restoring != true`) strictly forbid `delete`, and `restoring` cannot be downgraded or toggled back to `true` once committed (`allow update` protects active workspaces from deletion/downgrade).
10. **Archived Workspace Freeze & Atomic Ledger Locks**: Workspaces with `archived == true` freeze mutating writes across cycles, funds, members, and transactions. Rollover (`executeInterCycleRollover`), settlement confirmation, and bank-import deduplication use fixed deterministic document IDs and Firestore transactions/atomic locks.
11. **Serverless API Hardening (`api/`)**:
    - Strict origin-allowlist CORS (`Vary: Origin`, no wildcard `*`; allows explicit `APP_URL`, `ALLOWED_ORIGINS`, `VERCEL_URL`, localhost dev origins, and Capacitor origins).
    - UTF-8 byte-bounded request body parser (`MAX_REQUEST_BODY_BYTES = 256 KB` -> HTTP `413 PAYLOAD_TOO_LARGE`).
    - Firebase ID token verification rejects unexpected JWT `typ` headers and future `nbf` claims (`> nowSec + 60s`).
    - Path-segment safety (`isSafeDocId`) rejects traversal sequences (`..`, `/`, `\`) before constructing Firestore REST URLs.
    - `/api/chat` validates payload shape before consuming shared rate limits and enforces moderation locks across both Firebase accounts and client moderation checks.

## 2. The "Dirty Dozen+" Attack Payloads (Expected: PERMISSION_DENIED)
1. **Audit Log Tamper (UPDATE)**: Authenticated workspace owner attempts `updateDoc(audit_logs/log1, { action: 'EDITED' })` -> DENIED.
2. **Audit Log Deletion (DELETE)**: Authenticated workspace owner attempts `deleteDoc(audit_logs/log1)` -> DENIED.
3. **Approved Transaction Amount Tamper**: Owner attempts `updateDoc(transactions/tx1, { base_amount: 1 })` where `existing.status == 'APPROVED'` -> DENIED.
4. **Approved Transaction Hard Delete**: Owner attempts `deleteDoc(transactions/tx1)` -> DENIED.
5. **Shadow Field Injection**: Member attempts `create` on `transactions` with extra ghost key `isAdminOverride: true` -> DENIED by `hasOnly`.
6. **ID Poisoning**: Attacker writes document with 2KB ID containing invalid characters -> DENIED by `isValidId()` (and `isSafeDocId()` in REST helpers).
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
17. **Email Auto-Link Privilege Escalation**: Member in `member_emails` attempts to overwrite another user's role in `member_roles`, inject a second UID into `member_uids`, or toggle `migrated_pending_claim: true` via Action 1c -> DENIED.
18. **Member Self-Confirm Payment**: Regular `MEMBER` attempts to mark a `contribution_requests` or `settlement_items` record as `PAID` or reassign `member_id` -> DENIED.
19. **Active Workspace Escalation to `restoring: true` & Delete**: Owner of an active workspace attempts `updateDoc(ws, { restoring: true })` to unlock deletion or directly calls `deleteDoc(ws)` -> DENIED.
20. **Oversized API Payload / CORS Spoofing / Path Traversal**: Caller sends `> 256 KB` body -> HTTP `413`; untrusted origin receives no `Access-Control-Allow-Origin`; path-traversal doc ID (`../users`) -> rejected by `isSafeDocId`.

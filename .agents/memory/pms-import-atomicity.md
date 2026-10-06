---
name: PMS import atomicity
description: Multi-step imports that create a portfolio then attach data must be one server transaction
---
Rule: any flow that creates a portfolio and then saves its first data (snapshot/holding/attachment) must do all writes in one withTenantDbContext transaction — a two-request client flow leaves empty portfolio rows on failure (the blank "Wallfort PMS" bug).
**Why:** production got an empty PMS row when the second request of a create-then-save flow failed; fixed via atomic /api/pms/statement/import-new + rollback test (server/pmsImportRollback.test.ts pattern).
**How to apply:** new import endpoints should mirror that route; the Wealth Register bulk import is still non-atomic (follow-up proposed). Also: completion review rejects commits containing personal financial PDFs — chat-uploaded statements in attached_assets must be gitignored/untracked, not committed.

PMS statement attachments are private financial documents and require an exact, non-null tenant match for listing, viewing, and downloading.
**Why:** ordinary legacy-row compatibility may accept null tenant ownership, but that fallback is unsafe for original financial documents.
**How to apply:** resolve every document through its snapshot and portfolio, return not-found for null or mismatched tenants, and never include file bytes in vault listing responses.

PMS review and continuity receipts must bind the original uploaded bytes, not the PDF produced by unlocking.

**Why:** qpdf can regenerate document IDs on each decryption. The same encrypted source uploaded for review and save then produces different unlocked fingerprints and incorrectly fails file verification.

**How to apply:** Capture original bytes before unlocking, keep parsers on unlocked bytes, and use original bytes for both receipt issuance and verification. Retain tenant, actor, expiry and changed-file checks. Reject stale parse responses when the user selects a different file.

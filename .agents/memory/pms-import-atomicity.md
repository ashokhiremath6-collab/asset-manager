---
name: PMS import atomicity
description: Multi-step imports that create a portfolio then attach data must be one server transaction
---
Rule: any flow that creates a portfolio and then saves its first data (snapshot/holding/attachment) must do all writes in one withTenantDbContext transaction — a two-request client flow leaves empty portfolio rows on failure (the blank "Wallfort PMS" bug).
**Why:** production got an empty PMS row when the second request of a create-then-save flow failed; fixed via atomic /api/pms/statement/import-new + rollback test (server/pmsImportRollback.test.ts pattern).
**How to apply:** new import endpoints should mirror that route; the Wealth Register bulk import is still non-atomic (follow-up proposed). Also: completion review rejects commits containing personal financial PDFs — chat-uploaded statements in attached_assets must be gitignored/untracked, not committed.

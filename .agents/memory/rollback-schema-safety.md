---
name: Rollback schema safety
description: How to preserve production data and tenant isolation when restoring older application behavior.
---

When rolling application behavior back to an older checkpoint, retain declarations for every newer production table and column, plus matching RLS state and policies, even if the restored application no longer uses them.

**Why:** Publishing an older schema can interpret the rollback as instructions to delete newer production evidence and disable its tenant isolation. A valid code rollback is not automatically a safe database rollback.

**How to apply:** Before publishing any rollback, inspect the development-to-production schema diff. Require zero tables/columns/truncations to remove and no RLS disable/drop statements. Never approve a destructive migration merely to make production code match an older checkpoint.

A code-only change does not make the managed Publish operation code-only.

**Why:** Replit compares the actual development and production databases at publish time, so an unrelated difference can appear even when the current commit changes no schema. The documented flow has no skip-migration switch for an existing managed database.

**How to apply:** If the preview bundles unrelated changes, review them separately before approving. Prefer an existing live workflow for urgent edits rather than copying data or aligning development by stripping tenant protections.

For selective recovery of missing production records, do not recommend the production Settings → Point-in-time recovery restore as though it creates a separate recovery database.

**Why:** Official documentation checked on 2026-10-07 says confirmation overwrites the existing production database; that UI does not offer restoration into a separate database. A whole-database rewind can discard unrelated newer financial updates.

**How to apply:** Check current recovery documentation and the visible controls before giving instructions. Where separate historical access is unavailable, request Replit Support assistance with selective recovery rather than promising an isolated backup copy or directing the user to confirm a live restore.
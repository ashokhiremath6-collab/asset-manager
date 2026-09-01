---
name: Rollback schema safety
description: How to preserve production data and tenant isolation when restoring older application behavior.
---

When rolling application behavior back to an older checkpoint, retain declarations for every newer production table and column, plus matching RLS state and policies, even if the restored application no longer uses them.

**Why:** Publishing an older schema can interpret the rollback as instructions to delete newer production evidence and disable its tenant isolation. A valid code rollback is not automatically a safe database rollback.

**How to apply:** Before publishing any rollback, inspect the development-to-production schema diff. Require zero tables/columns/truncations to remove and no RLS disable/drop statements. Never approve a destructive migration merely to make production code match an older checkpoint.
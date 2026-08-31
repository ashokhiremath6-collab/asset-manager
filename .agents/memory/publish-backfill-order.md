---
name: Publish backfill ordering
description: Safe schema rules when Replit Publish must add tenant ownership columns to populated production tables.
---

Keep newly added ownership columns nullable in the physical development database when production already contains rows. Backfill and validate ownership before enabling tenant RLS, and reject null ownership on all new writes with consistency triggers. Preserve existing foreign-key actions during the additive rollout.

**Why:** Replit Publish diffs the physical development and production databases. If an RLS/setup script makes development columns `NOT NULL`, Publish can propose truncating the populated production table before adding them. Changing an existing foreign-key action can also trigger destructive table recreation.

**How to apply:** Before publishing an additive tenant migration, inspect development nullability and named constraints—not only the declarative schema. Permit legacy enum/check values through schema sync, normalize them in the validated backfill, then enforce normalized values for new writes.
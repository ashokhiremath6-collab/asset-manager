---
name: RLS after schema sync
description: Required ordering between Drizzle schema pushes and tenant-policy application.
---

Always run the RLS policy application after the final schema push. Do not run another schema push between policy application and tenant-isolation tests.

**Why:** A schema push can recreate or alter protected tables and leave forced RLS enabled with zero policies. The application still starts, but restricted-role queries then expose cross-tenant rows and isolation tests fail.

**How to apply:** Use the managed startup order `db:push && db:rls && ...`. If any validation or agent runs `db:push` separately afterward, rerun `db:rls` (or restart the managed workflow) before testing or delivering.

Existing CHECK constraints may remain unchanged after a successful Drizzle schema push.

**Why:** Widening a ledger asset-class allowlist in the schema declaration did not widen the existing database constraint; the push reported success anyway.

**How to apply:** Inspect the development constraint with `pg_get_constraintdef`, apply the matching additive change to the development database, and verify a real insert. Publish carries the development schema diff to production; do not add production startup/build migration code.
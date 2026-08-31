---
name: Named check constraint drift
description: Drizzle schema pushes may not update the expression of an existing named PostgreSQL CHECK constraint.
---

Do not assume a successful `db:push` changed the expression of an existing named PostgreSQL `CHECK` constraint. Verify the live constraint when a newly allowed enum-like value is still rejected.

**Why:** A schema push reported success while the database retained an older provider allowlist under the same constraint name.

**How to apply:** After changing a named check expression, inspect the database definition and use an explicit idempotent constraint-replacement migration or setup step when the live expression is stale. Run `db:rls` after any schema synchronization.
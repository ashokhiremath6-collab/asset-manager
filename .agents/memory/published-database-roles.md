---
name: Published database roles
description: How tenant RLS code should behave when custom PostgreSQL roles are not carried into the published database.
---

Custom PostgreSQL roles created in development may not exist in the published database. Published schema synchronization can also retain policy names while losing their predicates and `FORCE RLS`. The managed production owner may have `BYPASSRLS`, so it is not a safe fallback.

**Why:** A published Bank & Cash request failed because its dedicated development role was absent; inspection also showed the production owner had `BYPASSRLS`, the tables were not forced, and copied policies had empty predicates.

**How to apply:** Keep policy expressions and RLS enabled in the schema source of truth, not only in development setup scripts. Apply development security setup after schema synchronization, then publish through the supported schema-diff flow and inspect production predicates read-only. Never run production startup DDL or bypass RLS to make writes succeed. Request helpers must fail closed if the restricted role is absent and the current role can bypass RLS.

**Why explicit schema metadata matters:** Bank statement imports failed in production when policy names survived publishing but USING/WITH CHECK predicates did not. A successful development import alone did not catch that discrepancy. Regression checks must inspect both schema metadata and installed policy expressions.

On PostgreSQL 16, a `CREATEROLE` user may create a role but cannot immediately `ALTER` it. Create it with all safe attributes, validate them on later starts, then explicitly grant the new role to the creator so `SET ROLE` is allowed. Do not use `ADMIN current_user`: managed grantors can reject that as granting admin back to the grantor.
---
name: Published database roles
description: How tenant RLS code should behave when custom PostgreSQL roles are not carried into the published database.
---

Custom PostgreSQL roles created in development may not exist in the published database. Published schema synchronization can also retain policy names while losing their predicates and `FORCE RLS`. The managed production owner may have `BYPASSRLS`, so it is not a safe fallback.

**Why:** A published Bank & Cash request failed because its dedicated development role was absent; inspection also showed the production owner had `BYPASSRLS`, the tables were not forced, and copied policies had empty predicates.

**How to apply:** Provision custom runtime roles, grants, policy predicates, and forced RLS through a narrow, advisory-lock-protected production bootstrap before the server starts. Request helpers must still fail closed if the role is absent and the current role can bypass RLS.

On PostgreSQL 16, a `CREATEROLE` user may create a role but cannot immediately `ALTER` it without admin rights. Create the role with all safe attributes and `ADMIN current_user`; validate attributes on later starts rather than altering them.
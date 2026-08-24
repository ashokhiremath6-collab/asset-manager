---
name: Published database roles
description: How tenant RLS code should behave when custom PostgreSQL roles are not carried into the published database.
---

Custom PostgreSQL roles created in development may not exist in the published database even when tables and forced RLS policies do. Security-sensitive transaction helpers may use a dedicated role when it exists, but must also support the published app's ordinary non-superuser, non-BYPASSRLS role. If neither condition is safe, fail closed.

**Why:** A published Bank & Cash request failed because its dedicated development role was absent in production, while the production connection itself was already constrained by forced RLS.

**How to apply:** Before switching to a custom runtime role, inspect whether it exists and whether the current role can bypass RLS. Use the custom role when available; otherwise continue only for a non-superuser role without BYPASSRLS.
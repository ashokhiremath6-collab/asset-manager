# Phase 7B — RLS Pilot: rebalance_targets

## Summary

Phase 7B enables Row Level Security (RLS) on the `rebalance_targets` table as a
controlled pilot. It validates the end-to-end RLS pipeline — policy definition,
context injection via `withTenantDbContext`, and isolation enforcement — before
rolling out to all 23 tenant-aware tables in later phases.

## What was done

### 1. Routes wrapped in `withTenantDbContext` (`server/routes.ts`)

All four `rebalance_targets` route handlers are now wrapped:

```
GET    /api/rebalance-targets
POST   /api/rebalance-targets
PUT    /api/rebalance-targets/:id
DELETE /api/rebalance-targets/:id
```

Each handler calls `withTenantDbContext(userId, tenantId, async () => { ... })`.
Inside the callback the helper:
- verifies the user is an active member of `tenantId`
- opens a PostgreSQL transaction
- executes `SET LOCAL` on `app.active_tenant_id` and `app.current_user_id` so
  those values are available to any query running on that connection for the
  duration of the transaction

### 2. RLS policies created (`scripts/applyRlsPolicies.ts`)

Four policies on `rebalance_targets`:

| Policy name                             | Command | Clause                                     |
|-----------------------------------------|---------|---------------------------------------------|
| rebalance_targets_select_policy         | SELECT  | USING (tenant_id = current_app_tenant_id()) |
| rebalance_targets_insert_policy         | INSERT  | WITH CHECK (tenant_id = current_app_tenant_id()) |
| rebalance_targets_update_policy         | UPDATE  | USING … WITH CHECK (both clauses)          |
| rebalance_targets_delete_policy         | DELETE  | USING (tenant_id = current_app_tenant_id()) |

RLS is enabled with `ALTER TABLE rebalance_targets ENABLE ROW LEVEL SECURITY`.
`FORCE ROW LEVEL SECURITY` is **not** applied yet (Phase 7H).

The policies use the `current_app_tenant_id()` helper function (created in
Phase 7A) which reads the `app.active_tenant_id` GUC set by `withTenantDbContext`.

### 3. Idempotent setup script (`scripts/applyRlsPolicies.ts`)

Runs on every application startup (after `drizzle-kit push`) to ensure policies
survive schema migrations and environment restarts. Uses `DROP POLICY IF EXISTS`
before `CREATE POLICY` so it is fully idempotent.

### 4. Startup sequence updated (`package.json`, workflow)

```
npm run db:push && npm run db:rls && npm run dev
```

`db:rls` → `tsx scripts/applyRlsPolicies.ts`

This guarantees policies and helper functions exist before the Express server
starts, even after a fresh `drizzle-kit push` that may recreate constraints.

## Architecture notes

### Why `storage.*` inside the callback still works

The app DB user is the **table owner** and bypasses RLS by default
(no `FORCE ROW LEVEL SECURITY`). Queries made via the global `db` instance
(used by all `storage.*` methods) therefore return full result sets regardless
of `app.active_tenant_id`. The `withTenantDbContext` wrapper:

- adds application-layer tenant verification (membership check)
- sets the PostgreSQL GUCs for any future non-owner role or `FORCE` phase
- keeps all mutations inside a transaction for atomicity

**Active enforcement layer (now):** `resolveActiveTenantId` +
`assertRecordBelongsToTenant` + `checkTenantRole` (application layer).

**Future enforcement layer (Phase 7H):** `FORCE ROW LEVEL SECURITY` — at that
point the DB itself will reject cross-tenant access even if application guards
are bypassed, and no route changes will be needed because the context is already
set by the wrappers installed in this phase.

### Why policies are idempotently re-applied on startup

`drizzle-kit push` runs `ALTER TABLE` and `DROP/ADD CONSTRAINT` operations as
part of its schema sync. On some runs (particularly when FK constraints are
recreated) this can clear RLS state. The `db:rls` startup step re-applies all
policies in under 200 ms and is safe to run on every boot.

## Test results (`scripts/testRlsRebalanceTargets.ts`)

12/12 tests PASSED.

| # | Scenario | Result |
|---|----------|--------|
| 1 | RLS enabled on exactly `rebalance_targets` | PASS |
| 2 | All 4 policies present | PASS |
| 3 | App user (table owner) INSERT succeeds | PASS |
| 4 | Non-owner — SELECT without context → 0 rows | PASS |
| 5 | Non-owner — SELECT with correct context → 1 row | PASS |
| 6 | Non-owner — SELECT with wrong context → 0 rows | PASS |
| 7 | Non-owner — INSERT with mismatched tenant_id → rejected by RLS WITH CHECK | PASS |
| 8 | Non-owner — UPDATE own-tenant row → 1 row affected | PASS |
| 9 | Non-owner — UPDATE cross-tenant row → 0 rows affected | PASS |
| 10 | Non-owner — DELETE cross-tenant row → 0 rows affected | PASS |
| 11 | Non-owner — DELETE own-tenant row → 1 row affected | PASS |
| 12 | Context does not leak after transaction ends | PASS (×2) |

Test strategy: uses `SET LOCAL ROLE rls_test_role_phase7b` within a single
connection (no separate auth required) to impersonate a non-owner role that is
subject to all four RLS policies.

## Files changed

| File | Change |
|------|--------|
| `server/routes.ts` | 4 `rebalance_targets` handlers wrapped in `withTenantDbContext` |
| `scripts/applyRlsPolicies.ts` | New — idempotent RLS + helper function setup |
| `scripts/testRlsRebalanceTargets.ts` | New — 12-scenario RLS test suite |
| `package.json` | Added `db:rls` script |
| Workflow | `npm run db:push && npm run db:rls && npm run dev` |

## What is NOT in scope for this phase

- `FORCE ROW LEVEL SECURITY` — Phase 7H
- Rolling out RLS to the other 22 tenant-aware tables — Phase 7C onwards
- Changing `storage.*` methods to accept a `tx` parameter — Phase 7D
- Any UI changes

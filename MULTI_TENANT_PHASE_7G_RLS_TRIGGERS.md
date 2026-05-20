# Phase 7G — RLS pilot: triggers

**Date:** 2026-05-20
**Status:** COMPLETE — 14/14 tests passed
**RLS enabled on triggers:** YES
**FORCE RLS:** NO
**Total RLS-enabled tables:** 6 (decisions, goals, notes, rebalance_targets, triggers, watchlist)

---

## Files Changed

| File | Change |
|---|---|
| `scripts/applyRlsPolicies.ts` | Added triggers block: 4 policies + `ENABLE ROW LEVEL SECURITY` |
| `scripts/testRlsTriggers.ts` | New — 14-scenario RLS test |
| `MULTI_TENANT_PHASE_7G_RLS_TRIGGERS.md` | This document |

No changes to `server/storage.ts`, `server/routes.ts`, or `shared/schema.ts`
— those were completed during Phase 7G pre-work.

---

## SQL Policies Created

```sql
CREATE POLICY triggers_select_policy ON triggers
  FOR SELECT
  USING (tenant_id = current_app_tenant_id());

CREATE POLICY triggers_insert_policy ON triggers
  FOR INSERT
  WITH CHECK (tenant_id = current_app_tenant_id());

CREATE POLICY triggers_update_policy ON triggers
  FOR UPDATE
  USING  (tenant_id = current_app_tenant_id())
  WITH CHECK (tenant_id = current_app_tenant_id());

CREATE POLICY triggers_delete_policy ON triggers
  FOR DELETE
  USING (tenant_id = current_app_tenant_id());

ALTER TABLE triggers ENABLE ROW LEVEL SECURITY;
```

`current_app_tenant_id()` reads `current_setting('app.active_tenant_id', true)`,
set per-request by `withTenantDbContext`.

---

## applyRlsPolicies.ts Update

The triggers block was appended after the decisions block. Script remains
fully idempotent — all 4 policies are dropped with `DROP POLICY IF EXISTS`
before re-creation on every run. Startup output now shows 6 tables:

```
[rls] SQL helper functions: OK
[rls] rebalance_targets: 4 policies applied, RLS enabled
[rls] goals:             4 policies applied, RLS enabled
[rls] watchlist:         4 policies applied, RLS enabled
[rls] notes:             4 policies applied, RLS enabled
[rls] decisions:         4 policies applied, RLS enabled
[rls] triggers:          4 policies applied, RLS enabled
[rls] All RLS policies applied successfully.
```

> **Note:** On the Phase 7G deployment restart, `db:rls` ran before the
> edited `applyRlsPolicies.ts` was written to disk. The triggers policies
> were applied by running `npx tsx scripts/applyRlsPolicies.ts` directly
> immediately afterward. On all subsequent restarts the script runs
> correctly from startup since the file is now persisted.

---

## RLS Status

```sql
SELECT tablename FROM pg_tables
WHERE schemaname = 'public' AND rowsecurity = true
ORDER BY tablename;

 tablename
------------------
 decisions
 goals
 notes
 rebalance_targets
 triggers
 watchlist
```

```sql
SELECT relname, relrowsecurity, relforcerowsecurity
FROM pg_class WHERE relname = 'triggers' AND relkind = 'r';

 relname  | relrowsecurity | relforcerowsecurity
----------+----------------+---------------------
 triggers | t              | f
```

FORCE RLS is not set. The app DB user (`postgres`) is the table owner
and continues to bypass RLS — consistent with all prior phases.
FORCE is deferred to Phase 7H.

---

## Test Script — `scripts/testRlsTriggers.ts`

### Test design

| # | Scenario | Method |
|---|---|---|
| 1 | Exactly 6 tables have RLS enabled | `pg_tables WHERE rowsecurity=true` |
| 2 | All 4 triggers policies exist | `pg_policies WHERE tablename='triggers'` |
| 3 | Owner INSERT bypasses RLS | `pool.query` (postgres user) |
| 4 | Non-owner SELECT without context → 0 rows | `SET LOCAL ROLE rls_test_role_phase7g` |
| 5 | Non-owner SELECT with correct context → 1 row | `set_config('app.active_tenant_id', TENANT_A)` |
| 6 | Non-owner SELECT with wrong context → 0 rows | `set_config('app.active_tenant_id', FAKE_TENANT)` |
| 7 | Non-owner INSERT with mismatched tenant_id → rejected | `SAVEPOINT sp7` guard |
| 8 | Non-owner UPDATE own-tenant row → 1 row affected | `SET LOCAL ROLE` |
| 9 | Non-owner UPDATE cross-tenant row → 0 rows | RLS USING |
| 10 | Non-owner DELETE cross-tenant row → 0 rows | RLS USING |
| 11 | Non-owner DELETE own-tenant row → 1 row | cleanup |
| 12 | Two tenants, same company, separate rows confirmed | `pool.query` |
| 13a | `app.active_tenant_id` empty after transaction | fresh connection |
| 13b | `app.current_user_id` empty after transaction | fresh connection |

### Test Results

```
=== Phase 7G — RLS pilot: triggers ===

  setup  rls_test_role_phase7g created and granted

Test 1:  PASS  Exactly 6 tables have RLS enabled: decisions, goals, notes,
               rebalance_targets, triggers, watchlist
Test 2:  PASS  All 4 policies present (SELECT / INSERT / UPDATE / DELETE)
Test 3:  PASS  Inserted 2 test triggers — TENANT_A id=596fe4d5-…, TENANT_B id=92a54831-…
Test 4:  PASS  Non-owner: 0 rows without tenant context (RLS SELECT enforced)
Test 5:  PASS  Non-owner: own trigger visible with correct tenant context
Test 6:  PASS  Non-owner: 0 rows with wrong tenant context (cross-tenant isolation)
Test 7:  PASS  Non-owner: INSERT with mismatched tenant_id rejected —
               new row violates row-level security policy for table "triggers"
Test 8:  PASS  Non-owner: UPDATE own-tenant row succeeded
Test 9:  PASS  Non-owner: UPDATE cross-tenant row affected 0 rows (RLS USING enforced)
Test 10: PASS  Non-owner: DELETE cross-tenant row affected 0 rows (RLS enforced)
Test 11: PASS  Non-owner: DELETE own-tenant row succeeded (cleanup done)
Test 12: PASS  TENANT_B's trigger intact; TENANT_A's deleted via RLS —
               two-tenant model confirmed
Test 13: PASS  app.active_tenant_id is '' outside transaction (no leakage)
Test 13: PASS  app.current_user_id is '' outside transaction (no leakage)

All 14 tests PASSED.
```

---

## App Verification

**Startup:** clean — no errors, `[rls] All RLS policies applied successfully.`

**Route behaviour after Phase 7G pre-work + RLS:**

| Route | Behaviour |
|---|---|
| `GET /api/companies/:id/triggers` | Requires session; DB-level `company_id + tenant_id` filter; `withTenantDbContext` sets GUC |
| `POST /api/companies/:id/triggers` | Requires analyst role (correctly awaited); `tenantId` stamped server-side; RLS INSERT policy enforces match |
| `PATCH /api/triggers/:id` | Requires analyst; `getTrigger` + `assertRecordBelongsToTenant` pre-check; `withTenantDbContext`; RLS UPDATE enforces |
| `DELETE /api/triggers/:id` | Requires analyst; same ownership pre-check pattern; RLS DELETE enforces |
| viewer | Blocked at route level by `checkTenantRole("analyst")` |

---

## Rollback SQL

Do not execute unless something is broken:

```sql
ALTER TABLE triggers DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS triggers_select_policy ON triggers;
DROP POLICY IF EXISTS triggers_insert_policy ON triggers;
DROP POLICY IF EXISTS triggers_update_policy ON triggers;
DROP POLICY IF EXISTS triggers_delete_policy ON triggers;
```

---

## Remaining Risks

| Risk | Notes |
|---|---|
| App DB user is table owner — bypasses RLS | Known; by design until Phase 7H FORCE RLS. Route-level guards (`resolveActiveTenantId`, `assertRecordBelongsToTenant`, `withTenantDbContext`) provide effective enforcement now. |
| `getTrigger(id)` in PATCH/DELETE pre-check has no tenant filter | Intentional — fetches by PK only; `assertRecordBelongsToTenant` then verifies ownership before the DB operation runs inside `withTenantDbContext`. |
| FORCE ROW LEVEL SECURITY not set | Deferred to Phase 7H. Until then, privileged DB operations (migrations, seeds) bypass RLS transparently. |

---

## Recommendation for Next Table

**Phase 7H candidate: `catalysts`**

`catalysts` has an identical gap profile to `triggers` before Phase 7G
pre-work — the same 4-route block (`GET`, `POST`, `PATCH`, `DELETE`), same
auth gaps (`GET` unauthenticated, `PATCH`/`DELETE` completely open, `POST`
missing `await` on `checkTenantRole`), and 0 rows. The pre-work template
can be copied almost verbatim from Phase 7G:

1. Add `getCatalyst(id)` getter.
2. Fix `getCatalystsByCompany` to require `tenantId`.
3. Fix all 4 routes (auth + `withTenantDbContext` + `assertRecordBelongsToTenant`).
4. Fix `await` on `checkTenantRole` in POST.
5. Run `testCatalystsTenantIsolation.ts`.
6. Apply 4 policies + `ENABLE ROW LEVEL SECURITY`.
7. Run `testRlsCatalysts.ts`.

`peers` remains deferred — the `peer-comps` secondary route (which calls
`getPeersByCompany` without tenant context and silently calls `updatePeer`)
needs separate analysis before RLS on `peers` is safe.

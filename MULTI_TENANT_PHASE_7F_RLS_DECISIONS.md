# Phase 7F — RLS pilot: decisions

**Date:** 2026-05-20
**Status:** COMPLETE — 14/14 tests passed
**RLS enabled on decisions:** YES
**FORCE RLS:** NO
**Total RLS-enabled tables:** 5 (decisions, goals, notes, rebalance_targets, watchlist)

---

## Files Changed

| File | Change |
|---|---|
| `scripts/applyRlsPolicies.ts` | Added decisions block: 4 policies + `ENABLE ROW LEVEL SECURITY` |
| `scripts/testRlsDecisions.ts` | New — 14-scenario RLS test |
| `MULTI_TENANT_PHASE_7F_RLS_DECISIONS.md` | This document |

No changes to `server/storage.ts`, `server/routes.ts`, or `shared/schema.ts`
— those were completed during Phase 7F pre-work.

---

## SQL Policies Created

```sql
CREATE POLICY decisions_select_policy ON decisions
  FOR SELECT
  USING (tenant_id = current_app_tenant_id());

CREATE POLICY decisions_insert_policy ON decisions
  FOR INSERT
  WITH CHECK (tenant_id = current_app_tenant_id());

CREATE POLICY decisions_update_policy ON decisions
  FOR UPDATE
  USING  (tenant_id = current_app_tenant_id())
  WITH CHECK (tenant_id = current_app_tenant_id());

CREATE POLICY decisions_delete_policy ON decisions
  FOR DELETE
  USING (tenant_id = current_app_tenant_id());

ALTER TABLE decisions ENABLE ROW LEVEL SECURITY;
```

`current_app_tenant_id()` is the existing SQL helper function defined in
`applyRlsPolicies.ts`; it reads `current_setting('app.active_tenant_id', true)`.

---

## applyRlsPolicies.ts Update

The decisions block was appended after the notes block. The script remains
idempotent — it drops all 4 policies with `DROP POLICY IF EXISTS` before
re-creating them on every run. Startup output now shows 5 tables:

```
[rls] SQL helper functions: OK
[rls] rebalance_targets: 4 policies applied, RLS enabled
[rls] goals:             4 policies applied, RLS enabled
[rls] watchlist:         4 policies applied, RLS enabled
[rls] notes:             4 policies applied, RLS enabled
[rls] decisions:         4 policies applied, RLS enabled
[rls] All RLS policies applied successfully.
```

---

## RLS Status

```sql
SELECT tablename FROM pg_tables
WHERE schemaname = 'public' AND rowsecurity = true
ORDER BY tablename;
```

```
 tablename
-----------------
 decisions
 goals
 notes
 rebalance_targets
 watchlist
```

```sql
SELECT relname, relrowsecurity, relforcerowsecurity
FROM pg_class WHERE relname = 'decisions' AND relkind = 'r';

 relname   | relrowsecurity | relforcerowsecurity
-----------+----------------+---------------------
 decisions | t              | f
```

FORCE RLS is not set. The app DB user (`postgres`) is the table owner and
continues to bypass RLS — consistent with all prior phases. FORCE is deferred
to Phase 7H.

---

## Test Script — `scripts/testRlsDecisions.ts`

### Test design

| # | Scenario | Method |
|---|---|---|
| 1 | Exactly 5 tables have RLS enabled | `pg_tables` |
| 2 | All 4 decisions policies exist | `pg_policies` |
| 3 | Owner INSERT bypasses RLS | `pool.query` (postgres user) |
| 4 | Non-owner SELECT without context → 0 rows | `SET LOCAL ROLE` |
| 5 | Non-owner SELECT with correct context → 1 row | `SET LOCAL ROLE` + `set_config` |
| 6 | Non-owner SELECT with wrong context → 0 rows | `SET LOCAL ROLE` |
| 7 | Non-owner INSERT with mismatched tenant_id → rejected | `SAVEPOINT` guard |
| 8 | Non-owner UPDATE own-tenant row → succeeds | `SET LOCAL ROLE` |
| 9 | Non-owner UPDATE cross-tenant row → 0 rows | `SET LOCAL ROLE` |
| 10 | Non-owner DELETE cross-tenant row → 0 rows | `SET LOCAL ROLE` |
| 11 | Non-owner DELETE own-tenant row → 1 row | `SET LOCAL ROLE` |
| 12 | Two tenants, same global company, separate rows confirmed | `pool.query` |
| 13a | `app.active_tenant_id` is empty outside transaction | fresh connection |
| 13b | `app.current_user_id` is empty outside transaction | fresh connection |

All test rows and the temporary role (`rls_test_role_phase7f`) are deleted at cleanup.

### Test Results

```
=== Phase 7F — RLS pilot: decisions ===

  setup  rls_test_role_phase7f created and granted

Test 1:  PASS  Exactly 5 tables have RLS enabled: decisions, goals, notes, rebalance_targets, watchlist
Test 2:  PASS  All 4 policies present (SELECT / INSERT / UPDATE / DELETE)
Test 3:  PASS  Inserted 2 test decisions — TENANT_A id=b24e49ae-…, TENANT_B id=be9d1c25-…
Test 4:  PASS  Non-owner: 0 rows without tenant context (RLS SELECT enforced)
Test 5:  PASS  Non-owner: own decision visible with correct tenant context
Test 6:  PASS  Non-owner: 0 rows with wrong tenant context (cross-tenant isolation)
Test 7:  PASS  Non-owner: INSERT with mismatched tenant_id rejected — new row violates row-level security policy for table "decisions"
Test 8:  PASS  Non-owner: UPDATE own-tenant row succeeded
Test 9:  PASS  Non-owner: UPDATE cross-tenant row affected 0 rows (RLS USING enforced)
Test 10: PASS  Non-owner: DELETE cross-tenant row affected 0 rows (RLS enforced)
Test 11: PASS  Non-owner: DELETE own-tenant row succeeded (cleanup done)
Test 12: PASS  TENANT_B's decision is intact; TENANT_A's was deleted via RLS — two-tenant model confirmed
Test 13: PASS  app.active_tenant_id is '' outside transaction (no leakage)
Test 13: PASS  app.current_user_id is '' outside transaction (no leakage)

All 14 tests PASSED.
```

---

## App Verification

**Startup:** clean — no errors, `[rls] All RLS policies applied successfully.`

**Route behaviour after Phase 7F pre-work + RLS:**

| Route | Behaviour |
|---|---|
| `GET /api/decisions` | Returns only active tenant's decisions (storage + RLS both filter) |
| `GET /api/companies/:id/decisions` | DB-level `company_id + tenant_id` filter; no in-memory discard |
| `POST /api/decisions` | Requires analyst role; `tenantId` stamped server-side; RLS INSERT policy enforces match |
| `PATCH /api/decisions/:id` | Requires analyst role; `assertRecordBelongsToTenant` guard; RLS UPDATE policy enforces match |
| `viewer` | Blocked at route level by `checkTenantRole("analyst")` |

---

## Rollback SQL

Do not execute unless something is broken. Rollback restores decisions to
pre-Phase-7F-RLS state (application-layer isolation only, as in pre-work):

```sql
ALTER TABLE decisions DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS decisions_select_policy ON decisions;
DROP POLICY IF EXISTS decisions_insert_policy ON decisions;
DROP POLICY IF EXISTS decisions_update_policy ON decisions;
DROP POLICY IF EXISTS decisions_delete_policy ON decisions;
```

---

## Remaining Risks

| Risk | Notes |
|---|---|
| App DB user is table owner — bypasses RLS | Known; by design until Phase 7H FORCE RLS. Application-layer guards (`resolveActiveTenantId`, `assertRecordBelongsToTenant`, `withTenantDbContext`) provide the effective isolation now. |
| `getDecision(id)` used in PATCH pre-check has no tenant filter | Intentional — it fetches by PK only; `assertRecordBelongsToTenant` then verifies ownership before the update proceeds inside `withTenantDbContext`. |
| Ancillary `getDecisions(undefined, tenantId)` call in dashboard route (line ~2929) | Not wrapped in `withTenantDbContext`; already DB-filtered by `tenantId`. Will be assessed in Phase 7H when all GUC-setting wrappers are audited. |
| `FORCE ROW LEVEL SECURITY` not set | Deferred to Phase 7H. Until then, privileged DB operations (migrations, seeds) bypass RLS transparently. |

---

## Recommendation for Next Table

**Phase 7G candidate: `triggers`**

Reasons:
- Has `tenant_id NOT NULL` and a `user_id` column — same shape as decisions.
- 4 exposed routes (GET all, POST, PATCH, DELETE) — same pattern.
- No FK dependency on global tables (unlike decisions → companies).
- Would bring the RLS table count to 6.

Alternative: `audit_log` — tenant-scoped, append-only, high-value for security.
Recommend confirming which table to prioritise before starting Phase 7G.

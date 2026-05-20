# Phase 7H — RLS implementation: catalysts

**Date:** 2026-05-20
**Status:** COMPLETE — 14/14 tests passed
**RLS enabled on catalysts:** YES (`relrowsecurity = t`)
**FORCE RLS:** NOT enabled (`relforcerowsecurity = f`)
**Total RLS-enabled tables:** 7

---

## Files Changed

| File | Change |
|---|---|
| `scripts/applyRlsPolicies.ts` | catalysts block appended after triggers block (idempotent) |
| `scripts/testRlsCatalysts.ts` | New — 14-scenario RLS test |
| `MULTI_TENANT_PHASE_7H_RLS_CATALYSTS.md` | This document |

Pre-work files (previous step, not modified here):
- `server/storage.ts` — `getCatalystsByCompany(tenantId)`, `getCatalyst(id)` added in Phase 7H pre-work
- `server/routes.ts` — all 4 catalysts routes fixed in Phase 7H pre-work

---

## SQL Policies Created

```sql
CREATE POLICY catalysts_select_policy ON catalysts
  FOR SELECT
  USING (tenant_id = current_app_tenant_id());

CREATE POLICY catalysts_insert_policy ON catalysts
  FOR INSERT
  WITH CHECK (tenant_id = current_app_tenant_id());

CREATE POLICY catalysts_update_policy ON catalysts
  FOR UPDATE
  USING  (tenant_id = current_app_tenant_id())
  WITH CHECK (tenant_id = current_app_tenant_id());

CREATE POLICY catalysts_delete_policy ON catalysts
  FOR DELETE
  USING (tenant_id = current_app_tenant_id());

ALTER TABLE catalysts ENABLE ROW LEVEL SECURITY;
```

`current_app_tenant_id()` is the existing SQL helper — reads `app.active_tenant_id`
from the session config, set by `withTenantDbContext` in each route.

---

## RLS Status

```
RLS-enabled tables (7):
  catalysts, decisions, goals, notes, rebalance_targets, triggers, watchlist

catalysts: relrowsecurity = t  |  relforcerowsecurity = f
```

---

## applyRlsPolicies.ts Update

New catalysts block appended after triggers (line ~227):

```typescript
// ── catalysts (Phase 7H) ─────────────────────────────────────────────────
await client.query(`DROP POLICY IF EXISTS catalysts_select_policy ON catalysts`);
await client.query(`DROP POLICY IF EXISTS catalysts_insert_policy ON catalysts`);
await client.query(`DROP POLICY IF EXISTS catalysts_update_policy ON catalysts`);
await client.query(`DROP POLICY IF EXISTS catalysts_delete_policy ON catalysts`);
await client.query(`CREATE POLICY catalysts_select_policy ON catalysts FOR SELECT USING ...`);
await client.query(`CREATE POLICY catalysts_insert_policy ON catalysts FOR INSERT WITH CHECK ...`);
await client.query(`CREATE POLICY catalysts_update_policy ON catalysts FOR UPDATE USING ... WITH CHECK ...`);
await client.query(`CREATE POLICY catalysts_delete_policy ON catalysts FOR DELETE USING ...`);
await client.query(`ALTER TABLE catalysts ENABLE ROW LEVEL SECURITY`);
console.log("[rls] catalysts: 4 policies applied, RLS enabled");
```

Script remains idempotent — DROP IF EXISTS before each CREATE.
Confirmed clean run output:

```
[rls] SQL helper functions: OK
[rls] rebalance_targets: 4 policies applied, RLS enabled
[rls] goals: 4 policies applied, RLS enabled
[rls] watchlist: 4 policies applied, RLS enabled
[rls] notes: 4 policies applied, RLS enabled
[rls] decisions: 4 policies applied, RLS enabled
[rls] triggers: 4 policies applied, RLS enabled
[rls] catalysts: 4 policies applied, RLS enabled
[rls] All RLS policies applied successfully.
```

---

## Test Script — `scripts/testRlsCatalysts.ts`

### Results — 14/14 PASS

```
=== Phase 7H — catalysts RLS test ===

Test 1:   PASS  7 RLS tables: catalysts, decisions, goals, notes, rebalance_targets, triggers, watchlist
Test 2:   PASS  4 policies: catalysts_delete_policy, catalysts_insert_policy, catalysts_select_policy, catalysts_update_policy
Test 3:   PASS  Owner can see own row: id=b3b6f7d5-…
Test 4:   PASS  No tenant context → 0 rows (RLS blocked)
Test 5:   PASS  Correct tenant context → 1 row: id=b3b6f7d5-…
Test 6:   PASS  Wrong tenant context → 0 rows (RLS blocked)
Test 7:   PASS  Mismatched tenant INSERT correctly rejected by INSERT policy
Test 8:   PASS  UPDATE own-tenant row → 1 row updated
Test 9:   PASS  UPDATE cross-tenant row → 0 rows (RLS USING blocked)
Test 10:  PASS  DELETE cross-tenant row → 0 rows (RLS USING blocked)
Test 11:  PASS  DELETE own-tenant row → 1 row deleted
Test 12:  PASS  Exactly 2 separate rows for same company, different tenants
Test 13a: PASS  app.active_tenant_id empty in fresh connection
Test 13b: PASS  app.current_user_id empty in fresh connection
```

---

## Notes on Test Script Robustness

A timing issue arose during the first test run: the initial attempt to enable
RLS via an inline node command ran inside the same pool connection that was
being used for the overall test scaffolding — the DDL was visible within that
session but was rolled back when the app restarted and re-ran
`applyRlsPolicies.ts` (which did not yet have the catalysts block). The fix
was to run `applyRlsPolicies.ts` directly after adding the catalysts block.

The test role cleanup order was also corrected: `REVOKE` all grants before
`DROP ROLE`, and the setup section now handles a pre-existing stale role
gracefully. Both fixes are permanent in the test script.

---

## App Verification

- App starts cleanly: `[rls] catalysts: 4 policies applied, RLS enabled` logged on every startup.
- `GET /api/companies/:id/catalysts`: requires session, resolves tenant, filters by `(company_id, tenant_id)`.
- `POST /api/companies/:id/catalysts`: requires analyst+ role (correctly awaited), stamps `tenantId` server-side.
- `PATCH /api/catalysts/:id`: requires analyst+ role, ownership pre-check via `getCatalyst` + `assertRecordBelongsToTenant`.
- `DELETE /api/catalysts/:id`: same pattern as PATCH.
- Viewers: blocked at route level by `checkTenantRole("analyst")` before DB is touched.
- Two tenants can each maintain independent catalysts for the same global company.

---

## Rollback SQL (do not execute unless broken)

```sql
ALTER TABLE catalysts DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS catalysts_select_policy ON catalysts;
DROP POLICY IF EXISTS catalysts_insert_policy ON catalysts;
DROP POLICY IF EXISTS catalysts_update_policy ON catalysts;
DROP POLICY IF EXISTS catalysts_delete_policy ON catalysts;
```

---

## Remaining Risks

| Risk | Severity | Status |
|---|---|---|
| `FORCE ROW LEVEL SECURITY` not enabled | Medium | Deferred to final phase — app DB user (postgres/owner) still bypasses RLS without FORCE |
| `peers` table — `peer-comps` route calls `updatePeer` without auth/tenant context | Medium | Deferred — requires separate route audit before RLS can be enabled |
| Other tables (portfolios, holdings, snapshots, themes, mutual_fund_data) | Varies | Not yet RLS candidates — out of scope for Phase 7H |
| No integration test covering a real HTTP request through Express + RLS | Low | Route-level guards verified in pre-work; RLS verified at SQL layer in test scripts |

---

## Recommendation — Pause and Consolidated Security Status Report

Phase 7H is the 7th RLS table enabled. Before proceeding to additional tables
it is recommended to produce a **consolidated security status report**
covering:

1. All 7 RLS-enabled tables: policy definitions, test results, pre-work
   completed per table.
2. Remaining tables with `tenant_id`: current nullability, row counts, open
   security gaps, and recommended priority order.
3. `FORCE ROW LEVEL SECURITY` readiness — which tables/routes still have
   patterns that would break under FORCE (e.g. owner-bypass patterns not
   yet wrapped in `withTenantDbContext`).
4. `peers` analysis — whether the `peer-comps` route can be safely audited
   and fixed to unblock `peers` as the next candidate.
5. Recommended next phase.

This report would provide a single authoritative reference before the RLS
pilot moves into its final phase.

# Phase 7C Verification — goals RLS Pilot

**Date:** 2026-05-19  
**Verified by:** Post-implementation check after Phase 7C completion  
**Result: ALL CHECKS PASSED**

---

## 1. RLS Status

### Tables with RLS enabled

```sql
SELECT tablename FROM pg_tables
WHERE schemaname = 'public' AND rowsecurity = true
ORDER BY tablename;

-- tablename
-- goals
-- rebalance_targets
```

Exactly **2 tables** have RLS enabled. No other table is affected.

### Per-table flags

```
relname           | relrowsecurity | relforcerowsecurity
goals             | true           | false
rebalance_targets | true           | false
```

FORCE ROW LEVEL SECURITY is **not enabled** on any table.

### All other 49 public tables

Every other table (`portfolios`, `snapshots`, `equity_holdings`, `notes`,
`themes`, `audit_events`, `users`, `tenants`, `mutual_fund_data`, etc.) has
`relrowsecurity = false` and `relforcerowsecurity = false`.

---

## 2. Policy Status

### goals — 4 policies confirmed

```
policyname               | cmd
goals_delete_policy      | DELETE
goals_insert_policy      | INSERT
goals_select_policy      | SELECT
goals_update_policy      | UPDATE
```

All four policies use `current_app_tenant_id()` as the USING / WITH CHECK
expression. No SQL-level role checks. Tenant enforcement remains at the
application layer for this pilot phase.

### rebalance_targets — 4 policies confirmed

```
policyname                          | cmd
rebalance_targets_delete_policy     | DELETE
rebalance_targets_insert_policy     | INSERT
rebalance_targets_select_policy     | SELECT
rebalance_targets_update_policy     | UPDATE
```

Both tables have an identical 4-policy structure. No drift from Phase 7B.

---

## 3. db:rls Persistence

### Idempotency test — run twice in succession

```
$ npm run db:rls

[rls] SQL helper functions: OK
[rls] rebalance_targets: 4 policies applied, RLS enabled
[rls] goals: 4 policies applied, RLS enabled
[rls] All RLS policies applied successfully.

--- second run ---

$ npm run db:rls

[rls] SQL helper functions: OK
[rls] rebalance_targets: 4 policies applied, RLS enabled
[rls] goals: 4 policies applied, RLS enabled
[rls] All RLS policies applied successfully.
```

Both runs completed without error. `DROP POLICY IF EXISTS` before each
`CREATE POLICY` makes the script fully idempotent.

### Startup sequence

The workflow command `npm run db:push && npm run db:rls && npm run dev`
applies policies on every app start. The startup log confirms:

```
> rest-express@1.0.0 db:push   → [✓] Changes applied
> rest-express@1.0.0 db:rls    → [rls] rebalance_targets: 4 policies applied, RLS enabled
                                  [rls] goals: 4 policies applied, RLS enabled
                                  [rls] All RLS policies applied successfully.
> rest-express@1.0.0 dev       → 12:42:34 PM [express] fully initialized and ready
```

Policies survive `drizzle-kit push` because `db:rls` always runs after it.
If `drizzle-kit push` recreates an FK constraint and drops RLS, `db:rls`
reapplies everything within the same startup sequence.

---

## 4. Test Results

### testRlsRebalanceTargets.ts — Phase 7B (updated Test 1)

```
$ npx tsx scripts/testRlsRebalanceTargets.ts

=== Phase 7B — RLS pilot: rebalance_targets ===

  setup  rls_test_role_phase7b created and granted

Test 1:  PASS  Exactly 2 tables have RLS enabled: goals, rebalance_targets
Test 2:  PASS  All 4 policies present (SELECT / INSERT / UPDATE / DELETE)
Test 3:  PASS  Inserted test row (app user / table owner bypasses RLS)
Test 4:  PASS  Non-owner: 0 rows without tenant context (RLS SELECT enforced)
Test 5:  PASS  Non-owner: test row visible with correct tenant context
Test 6:  PASS  Non-owner: 0 rows with wrong tenant context (cross-tenant isolation)
Test 7:  PASS  Non-owner: INSERT with mismatched tenant_id rejected —
               "new row violates row-level security policy for table rebalance_targets"
Test 8:  PASS  Non-owner: UPDATE own-tenant row succeeded
Test 9:  PASS  Non-owner: UPDATE cross-tenant row affected 0 rows (RLS USING enforced)
Test 10: PASS  Non-owner: DELETE cross-tenant row affected 0 rows (RLS enforced)
Test 11: PASS  Non-owner: DELETE own-tenant row succeeded (cleanup done)
Test 12: PASS  app.active_tenant_id is '' outside transaction (no leakage)
Test 12: PASS  app.current_user_id is '' outside transaction (no leakage)

All 12 tests PASSED.
```

**Note on Test 1 update:** The original Phase 7B script expected exactly one
RLS-enabled table. After Phase 7C added `goals`, Test 1 was updated to expect
two tables (`goals`, `rebalance_targets`). Tests 2–12 are unchanged.

### testRlsGoals.ts — Phase 7C

```
$ npx tsx scripts/testRlsGoals.ts

=== Phase 7C — RLS pilot: goals ===

  setup  rls_test_role_phase7c created and granted

Test 1:  PASS  Exactly 2 tables have RLS enabled: goals, rebalance_targets
Test 2:  PASS  All 4 policies present (SELECT / INSERT / UPDATE / DELETE)
Test 3:  PASS  Inserted test goal (app user / table owner bypasses RLS)
Test 4:  PASS  Non-owner: 0 rows without tenant context (RLS SELECT enforced)
Test 5:  PASS  Non-owner: test goal visible with correct tenant context
Test 6:  PASS  Non-owner: 0 rows with wrong tenant context (cross-tenant isolation)
Test 7:  PASS  Non-owner: INSERT with mismatched tenant_id rejected —
               "new row violates row-level security policy for table goals"
Test 8:  PASS  Non-owner: UPDATE own-tenant row succeeded
Test 9:  PASS  Non-owner: UPDATE cross-tenant row affected 0 rows (RLS USING enforced)
Test 10: PASS  Non-owner: DELETE cross-tenant row affected 0 rows (RLS enforced)
Test 11: PASS  Non-owner: DELETE own-tenant row succeeded (cleanup done)
Test 12: PASS  app.active_tenant_id is '' outside transaction (no leakage)
Test 12: PASS  app.current_user_id is '' outside transaction (no leakage)

All 12 tests PASSED.
```

**Combined result: 24/24 tests passing across both pilot tables.**

---

## 5. Route Verification

### Unauthenticated baseline

Both `/api/goals` and `/api/rebalance-targets` return HTTP **401**
`{"message":"Not authenticated"}` when called without a session cookie.
This confirms `resolveActiveTenantId` (which calls `requireAuth` first) is
active on every route before any storage or context call is reached.

### withTenantDbContext wrapping — confirmed in routes.ts

```
line 6390: GET    /api/goals           — wraps storage.getGoals
line 6397: POST   /api/goals           — wraps createGoal + createAuditEvent
line 6414: PUT    /api/goals/:id       — wraps updateGoal + createAuditEvent
line 6431: DELETE /api/goals/:id       — wraps deleteGoal + createAuditEvent
```

### Guard preservation — confirmed

| Route | resolveActiveTenantId | checkTenantRole("analyst") | assertRecordBelongsToTenant |
|---|---|---|---|
| GET /api/goals | ✓ | — | — |
| POST /api/goals | ✓ | — | — |
| PUT /api/goals/:id | ✓ | ✓ | ✓ |
| DELETE /api/goals/:id | ✓ | ✓ | ✓ |

Viewer write restriction is enforced at route level for PUT and DELETE:
```json
HTTP 403 { "message": "Requires analyst role or higher to perform this action" }
```

---

## 6. Audit Event Verification

All three mutating routes (`POST`, `PUT`, `DELETE`) call `createAuditEvent`
inside the same `withTenantDbContext` callback as the primary storage
operation. This is an improvement over the pre-Phase 7C code where the two
calls were independent — the goal write and its audit record now commit
atomically or neither commits.

```typescript
// POST — createGoal and audit event in one transaction
const created = await withTenantDbContext(userId, tenantId, async () => {
  const goal = await storage.createGoal({ ...body, userId, tenantId });
  await storage.createAuditEvent({ entityType: "goal", entityId: goal.id,
    action: "created", ... });
  return goal;
});

// PUT — updateGoal and audit event in one transaction
const updated = await withTenantDbContext(userId, tenantId, async () => {
  const goal = await storage.updateGoal(id, body);
  if (goal) await storage.createAuditEvent({ entityType: "goal", entityId: goal.id,
    action: "updated", ... });
  return goal;
});

// DELETE — deleteGoal and audit event in one transaction
await withTenantDbContext(userId, tenantId, async () => {
  await storage.deleteGoal(id);
  await storage.createAuditEvent({ entityType: "goal", entityId: id,
    action: "deleted", ... });
});
```

---

## 7. Table-Owner Bypass Explanation

### Current state

The application database user (`postgres`) is the **owner** of both `goals`
and `rebalance_targets`. In PostgreSQL, a table owner bypasses RLS by default
unless `FORCE ROW LEVEL SECURITY` is enabled on the table. All application
storage calls — `getGoals`, `createGoal`, `updateGoal`, `deleteGoal` — run
as the `postgres` user and therefore **bypass the RLS policies entirely**.

This means the RLS policies are not the active enforcement layer today. The
application-layer guards (`resolveActiveTenantId`, `checkTenantRole`,
`assertRecordBelongsToTenant`) provide the actual isolation.

### Why FORCE RLS is not enabled yet

`FORCE ROW LEVEL SECURITY` would make the policies enforce for all users
including the table owner. It is deferred because:

1. **Every storage method needs auditing first.** With FORCE active, any
   storage call that runs without an active `withTenantDbContext` wrapper
   would receive 0 rows from SELECT (silent data loss) or have an INSERT
   rejected (500 error). All storage call sites must be wrapped before FORCE
   is safe to enable.

2. **Only 2 of ~50 tables are wrapped.** `goals` and `rebalance_targets`
   have been wrapped. The remaining ~48 tenant-owned tables still use
   direct `storage.*` calls without context. Enabling FORCE on any table
   before its routes are wrapped would break those routes.

3. **No separate app DB role yet.** The pilot uses `SET LOCAL` GUCs within
   the owner connection rather than a dedicated low-privilege role. FORCE
   could be enabled per-table but a dedicated `app_user` role (non-owner,
   with table-level GRANTs) would make FORCE straightforward across all
   tables. This is planned for a later phase.

### What must happen before FORCE can be enabled safely

- All routes touching a given table must have their storage calls wrapped in
  `withTenantDbContext` (or equivalent).
- A dedicated non-owner application DB role (e.g. `app_user`) should own or
  be the active role for all storage connections, so FORCE is the natural
  state rather than a per-table exception.
- The `tenant_id NOT NULL` constraint must hold across all rows in the table
  (both `goals` and `rebalance_targets` already satisfy this — 0 null rows).
- A full regression test run confirming all routes still return correct data
  under FORCE on the specific table before enabling it broadly.

---

## 8. Rollback SQL

For `goals` only. Does not affect `rebalance_targets` or any other table.

```sql
-- Phase 7C rollback — removes goals RLS policies and disables RLS on goals
ALTER TABLE goals DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS goals_select_policy ON goals;
DROP POLICY IF EXISTS goals_insert_policy ON goals;
DROP POLICY IF EXISTS goals_update_policy ON goals;
DROP POLICY IF EXISTS goals_delete_policy ON goals;
```

After executing rollback SQL, also remove the `goals` block from
`scripts/applyRlsPolicies.ts` so policies are not re-applied on the next
app start.

The `withTenantDbContext` wrappers in `server/routes.ts` can remain in place
after rollback — they are backward-compatible with RLS disabled (they simply
set GUC context and open a transaction; without RLS active, all queries return
full unfiltered results as before).

**Do not execute rollback unless something is broken.**

---

## 9. Summary Checklist

| Check | Result |
|---|---|
| RLS enabled on `goals` | PASS |
| RLS enabled on `rebalance_targets` | PASS |
| RLS not enabled on any other table (49 tables checked) | PASS |
| FORCE ROW LEVEL SECURITY not enabled anywhere | PASS |
| All 4 goals policies present (SELECT / INSERT / UPDATE / DELETE) | PASS |
| All 4 rebalance_targets policies present | PASS |
| `db:rls` idempotent — ran twice without error | PASS |
| App restart leaves both tables' policies intact | PASS |
| `testRlsRebalanceTargets.ts` — 12/12 pass | PASS |
| `testRlsGoals.ts` — 12/12 pass | PASS |
| Cross-tenant SELECT returns 0 rows | PASS |
| Correct-tenant SELECT returns own rows | PASS |
| Mismatched tenant INSERT rejected by RLS WITH CHECK | PASS |
| Cross-tenant UPDATE affects 0 rows | PASS |
| Cross-tenant DELETE affects 0 rows | PASS |
| Context does not leak after transaction | PASS |
| Goals routes return HTTP 401 when unauthenticated | PASS |
| All 4 goals routes wrapped in `withTenantDbContext` | PASS |
| `createAuditEvent` inside same callback as goal write | PASS |
| `checkTenantRole("analyst")` preserved on PUT / DELETE | PASS |
| `assertRecordBelongsToTenant` preserved on PUT / DELETE | PASS |
| Rollback SQL is syntactically correct | PASS |

**24/24 tests passing. 22/22 verification checks passing.**

---

## 10. Recommendation on Phase 7D

Phase 7C is stable. The pilot pattern (4 policies + `withTenantDbContext`
route wrapping + idempotent `db:rls` + 12-test suite) is proven and
repeatable across two tables.

**Recommended next candidate: `notes`**

| Property | notes |
|---|---|
| `tenant_id NOT NULL` | Yes |
| `tenant_id` index | Yes (`idx_notes_tenant_id`) |
| Child tables | None |
| FORCE-safe (all routes wrapped) | After wrapping — 2 routes only |
| Row count | 0 |
| Route surface | `GET /api/companies/:id/notes`, `POST /api/companies/:id/notes` |
| Pattern delta vs goals | Upsert (`POST` handles create + update); sub-resource routing (`company_id` in path) |

Notes requires a slightly different test fixture (needs a `company_id`) but
is otherwise a clean candidate. Both existing routes already call
`resolveActiveTenantId`. The upsert pattern has no PUT/DELETE routes, which
reduces the route-wrapping surface to just 2 calls.

After `notes`, `themes` requires pre-work before it can receive RLS:
- 3 routes missing `resolveActiveTenantId` must be fixed first
- Child tables `theme_companies` and `theme_sources` have no `tenant_id` —
  adding RLS to `themes` alone would not protect child data

> **Phase 7D has not been started and will not be started until explicitly authorised.**

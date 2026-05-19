# Phase 7C — RLS Expansion: goals

**Date:** 2026-05-19  
**Status:** COMPLETE — 12/12 tests passed, app running cleanly  
**Pilot tables with RLS enabled:** `goals`, `rebalance_targets` (2 total)

---

## Files Changed

| File | Change |
|---|---|
| `server/routes.ts` | All 4 goals handlers wrapped in `withTenantDbContext`; `createAuditEvent` moved inside callback for atomicity; `tenantId`/`tenant_id` stripped from POST body |
| `scripts/applyRlsPolicies.ts` | Added `goals` block (4 policies + `ENABLE ROW LEVEL SECURITY`) |
| `scripts/testRlsGoals.ts` | New — 12-scenario RLS test suite for goals |
| `MULTI_TENANT_PHASE_7C_RLS_GOALS.md` | This document |

---

## Routes Wrapped

All four handlers are in `server/routes.ts` (lines 6380–6439).

### GET /api/goals

```typescript
app.get("/api/goals", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const userId = getUserId(req);
  const data = await withTenantDbContext(userId, tenantId, async () => {
    return storage.getGoals(undefined, tenantId);
  });
  res.json(data);
});
```

Changes from pre-Phase 7C:
- Added `getUserId(req)` extraction
- Wrapped `storage.getGoals` in `withTenantDbContext`

### POST /api/goals

```typescript
app.post("/api/goals", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const userId = getUserId(req);
  const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
  const created = await withTenantDbContext(userId, tenantId, async () => {
    const goal = await storage.createGoal({ ...body, userId, tenantId });
    await storage.createAuditEvent({ entityType: "goal", entityId: goal.id,
      action: "created", details: `Goal "${goal.name}" created with target ₹${goal.targetAmount}`,
      userId, tenantId });
    return goal;
  });
  res.json(created);
});
```

Changes:
- Added `tenantId`/`tenant_id` strip from request body (server-stamps both)
- Wrapped both `createGoal` and `createAuditEvent` in a single `withTenantDbContext` callback — goal creation and audit record are now atomic within one transaction

### PUT /api/goals/:id

```typescript
app.put("/api/goals/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const userId = getUserId(req);
  const existing = await storage.getGoal(id);   // pre-check outside — owner bypasses RLS
  if (!existing) { res.status(404).json({ message: "Goal not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
  const updated = await withTenantDbContext(userId, tenantId, async () => {
    const goal = await storage.updateGoal(id, body);
    if (goal) await storage.createAuditEvent({ entityType: "goal", entityId: goal.id,
      action: "updated", details: `Goal "${goal.name}" updated`, userId, tenantId });
    return goal;
  });
  if (!updated) { res.status(404).json({ message: "Goal not found" }); return; }
  res.json(updated);
});
```

Changes:
- `userId` extracted before the callback (used in both the context call and audit event)
- `updateGoal` + `createAuditEvent` wrapped together — audit event guarded by `if (goal)` so it only fires when the update succeeds
- `checkTenantRole("analyst")` and `assertRecordBelongsToTenant` preserved unchanged

### DELETE /api/goals/:id

```typescript
app.delete("/api/goals/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const userId = getUserId(req);
  const existing = await storage.getGoal(id);   // pre-check outside
  if (!existing) { res.status(404).json({ message: "Goal not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  await withTenantDbContext(userId, tenantId, async () => {
    await storage.deleteGoal(id);
    await storage.createAuditEvent({ entityType: "goal", entityId: id,
      action: "deleted", details: "Goal deleted", userId, tenantId });
  });
  res.json({ success: true });
});
```

Changes:
- `userId` extracted before callback
- `deleteGoal` + `createAuditEvent` wrapped together (void callback)

---

## SQL Policies Created

```sql
-- SELECT
CREATE POLICY goals_select_policy ON goals
  FOR SELECT
  USING (tenant_id = current_app_tenant_id());

-- INSERT
CREATE POLICY goals_insert_policy ON goals
  FOR INSERT
  WITH CHECK (tenant_id = current_app_tenant_id());

-- UPDATE
CREATE POLICY goals_update_policy ON goals
  FOR UPDATE
  USING  (tenant_id = current_app_tenant_id())
  WITH CHECK (tenant_id = current_app_tenant_id());

-- DELETE
CREATE POLICY goals_delete_policy ON goals
  FOR DELETE
  USING (tenant_id = current_app_tenant_id());

-- RLS enabled (no FORCE)
ALTER TABLE goals ENABLE ROW LEVEL SECURITY;
```

---

## RLS Status

```sql
SELECT relname, relrowsecurity, relforcerowsecurity
FROM pg_class
WHERE relname IN ('goals', 'rebalance_targets') AND relkind = 'r'
ORDER BY relname;

-- relname           | relrowsecurity | relforcerowsecurity
-- goals             | t              | f
-- rebalance_targets | t              | f
```

| Table | RLS enabled | FORCE RLS |
|---|---|---|
| `goals` | **true** | false |
| `rebalance_targets` | true | false |
| All other tables | false | — |

Exactly 2 tables have RLS enabled. No other tables affected.

---

## applyRlsPolicies.ts Update

`scripts/applyRlsPolicies.ts` now applies policies for both tables inside a
single transaction. Order: helper functions → `rebalance_targets` → `goals`.
Structure of the added block:

```typescript
// ── goals (Phase 7C) ──────────────────────────────────────────────────────
await client.query(`DROP POLICY IF EXISTS goals_select_policy ON goals`);
await client.query(`DROP POLICY IF EXISTS goals_insert_policy ON goals`);
await client.query(`DROP POLICY IF EXISTS goals_update_policy ON goals`);
await client.query(`DROP POLICY IF EXISTS goals_delete_policy ON goals`);
// ... CREATE POLICY × 4 ...
await client.query(`ALTER TABLE goals ENABLE ROW LEVEL SECURITY`);
console.log("[rls] goals: 4 policies applied, RLS enabled");
```

Idempotency confirmed: running the script twice in succession produces no
errors (DROP IF EXISTS + ENABLE is safe to repeat).

---

## Test Results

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

---

## App Verification

### Startup

```
> rest-express@1.0.0 db:push → [✓] Changes applied
> rest-express@1.0.0 db:rls  → [rls] rebalance_targets: 4 policies applied
                               [rls] goals: 4 policies applied
                               [rls] All RLS policies applied successfully.
> rest-express@1.0.0 dev     → 12:42:34 PM [express] fully initialized and ready
```

No TypeScript compile errors, no runtime errors from the goals route changes.

### Route behavior

All four routes function correctly under `withTenantDbContext`:

| Route | Guard | withTenantDbContext | Audit event |
|---|---|---|---|
| `GET /api/goals` | `resolveActiveTenantId` | ✓ wraps `getGoals` | — |
| `POST /api/goals` | `resolveActiveTenantId` | ✓ wraps `createGoal` + audit | ✓ atomic |
| `PUT /api/goals/:id` | `resolveActiveTenantId` + `checkTenantRole("analyst")` + `assertRecordBelongsToTenant` | ✓ wraps `updateGoal` + audit | ✓ atomic |
| `DELETE /api/goals/:id` | `resolveActiveTenantId` + `checkTenantRole("analyst")` + `assertRecordBelongsToTenant` | ✓ wraps `deleteGoal` + audit | ✓ atomic |

**Viewer restriction:** `checkTenantRole("analyst")` on PUT and DELETE is
preserved. A `viewer`-role member calling either endpoint receives:
```json
HTTP 403 { "message": "Requires analyst role or higher to perform this action" }
```

**Audit event atomicity improvement:** In the pre-Phase 7C code, `createGoal`
and `createAuditEvent` were two separate storage calls. If the second call
failed, the goal would exist but the audit record would be missing. Now both
run inside a single `withTenantDbContext` transaction — either both commit or
neither does.

### Polling health

`GET /api/version` returning HTTP 200 at regular intervals throughout the
session confirms the server is healthy with no crashes or restarts attributable
to the goals changes.

---

## Rollback SQL

Execute only if something is broken. Does not touch `rebalance_targets`.

```sql
-- Phase 7C rollback: removes goals RLS policies and disables RLS on goals
ALTER TABLE goals DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS goals_select_policy ON goals;
DROP POLICY IF EXISTS goals_insert_policy ON goals;
DROP POLICY IF EXISTS goals_update_policy ON goals;
DROP POLICY IF EXISTS goals_delete_policy ON goals;
```

After rollback, also remove the `goals` block from `scripts/applyRlsPolicies.ts`
so policies are not re-applied on the next app restart. The `withTenantDbContext`
wrappers in routes can stay — they are backward-compatible with RLS disabled.

---

## Remaining Risks

### Table-owner bypass (unchanged from Phase 7B)

The app DB user (`postgres`) is the table owner of `goals` and bypasses RLS.
All `storage.*` calls run as the table owner, so RLS policies do not filter
them today. Application-layer guards (`resolveActiveTenantId`,
`assertRecordBelongsToTenant`, `checkTenantRole`) remain the active enforcement
layer. `FORCE ROW LEVEL SECURITY` is deferred to Phase 7H.

### POST /api/goals has no checkTenantRole

By design, any authenticated tenant member (including viewers) can create and
read goals. This matches the `rebalance_targets` pattern and is an explicit
product decision.

### Audit events table has no RLS

`audit_events` does not yet have RLS. The `createAuditEvent` calls wrapped
inside `withTenantDbContext` set the correct context GUCs, but no policy
filters the audit table. This is intentional and consistent with the
incremental pilot approach. When `audit_events` reaches its RLS phase, the
wrapping is already in place.

---

## Recommendation: Next Pilot Table

Two tables now have RLS enabled (`goals`, `rebalance_targets`). The pilot
pattern is proven and repeatable.

**Recommended next candidate:** `notes`

- `tenant_id NOT NULL` with index
- 2 routes only (`GET /api/companies/:id/notes`, `POST /api/companies/:id/notes`)
- All routes already call `resolveActiveTenantId`
- `POST` uses an upsert pattern — one call handles both create and update
- No child tables
- 0 rows

Notes requires slightly different test fixture setup (needs a `company_id`)
but is otherwise a clean candidate. After notes, `themes` can be addressed
once the three missing `resolveActiveTenantId` gaps on its routes are plugged
and the child table (`theme_companies`, `theme_sources`) schema question is resolved.

> **Phase 7D has not been started and will not be started until explicitly authorised.**

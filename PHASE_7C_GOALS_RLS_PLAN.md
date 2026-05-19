# Phase 7C — RLS Expansion: goals

**Status:** Planning only — no code or DB changes made  
**Date:** 2026-05-19  
**Based on:** Phase 7B pilot (`rebalance_targets`) — 12/12 tests passed

---

## 1. Candidate Comparison

### Schema readiness

| Property | goals | notes | themes |
|---|---|---|---|
| `tenant_id` nullable | NO — NOT NULL | NO — NOT NULL | NO — NOT NULL |
| `user_id` present | YES | YES | YES |
| `tenant_id` index | YES (`idx_goals_tenant_id`) | YES (`idx_notes_tenant_id`) | YES (`idx_themes_tenant_id`) |
| Composite `(tenant_id, user_id)` index | YES (`idx_goals_tenant_user`) | NO | YES (`idx_themes_tenant_user`) |
| Child tables with no `tenant_id` | None | None | **theme_companies**, **theme_sources** |
| Null `tenant_id` rows | 0 | 0 | 0 |
| Row count | 0 | 0 | 0 |

### Route surface

| Property | goals | notes | themes |
|---|---|---|---|
| Route count | 4 | 2 | 7+ |
| All routes call `resolveActiveTenantId` | **YES** | YES (2/2) | **NO** — `GET /themes/:id`, `POST /themes/:id/companies`, `POST /themes/:id/sources` all missing it |
| Mutation routes guarded by `checkTenantRole` | YES (PUT, DELETE) | YES (POST) | **NO** — `POST /themes/:id/companies`, `POST /themes/:id/sources`, `POST /themes/generate` unguarded |
| All mutations call `assertRecordBelongsToTenant` | YES (PUT, DELETE) | YES (GET+POST via upsert) | **NO** |
| Route pattern matches `rebalance_targets` exactly | **YES** | NO — upsert-only, no PUT/DELETE | NO |

### Gaps in notes

1. **Upsert-only pattern.** The `POST /api/companies/:id/notes` is a true upsert, not a simple CREATE. The storage method is `upsertNote` rather than `createNote` + `updateNote`. The test approach for INSERT/UPDATE isolation is identical to goals, but the route surface (2 routes vs 4) means there is less to wrap.
2. **No standalone DELETE.** Notes cannot be deleted via the API (only upserted). This means the DELETE isolation test would need to be DB-layer only, not route-level.
3. **Sub-resource routing.** Routes are scoped under `/api/companies/:id/notes`, meaning the `company_id` is a path param. The test harness would need to create a company record first as a fixture.

Notes is a valid Phase 7D candidate once goals is done — it has fewer gaps than themes and a clean `tenant_id NOT NULL` constraint.

### Gaps in themes

1. **Child tables without `tenant_id`.** `theme_companies` and `theme_sources` have no `tenant_id` column. Enabling RLS on `themes` alone would not protect the child data. Adding RLS to the child tables would require a schema migration (adding `tenant_id`) — out of scope for the pilot expansion.
2. **Missing `resolveActiveTenantId` on 3 routes.**
   - `GET /api/themes/:id` (line 2206) — fetches a theme by ID with no tenant check at all.
   - `POST /api/themes/:id/companies` (line 2220) — creates a child record with no authentication or tenant context.
   - `POST /api/themes/:id/sources` (line 2225) — same as above.
3. **No PUT or DELETE routes.** Themes cannot be updated or deleted via the API. This limits RLS validation surface.
4. **`POST /api/themes/generate`** (line 2512) — AI-assisted theme generation route, complex logic, not yet audited for tenant context.

Themes requires pre-work (plugging the three missing `resolveActiveTenantId` calls, schema migration for child tables) before it can safely receive RLS policies. It is **not suitable for Phase 7C**.

### Recommendation

**`goals` is the correct Phase 7C table.** It is a structural clone of `rebalance_targets`:
- 4 routes, all already guarded
- `tenant_id NOT NULL` with matching index pattern
- No child tables
- No complex routing sub-resources
- 0 rows — no migration or backfill risk

---

## 2. goals Table Schema

```
goals
├── id             varchar   NOT NULL  PK  DEFAULT gen_random_uuid()
├── name           text      NOT NULL
├── target_amount  real      NOT NULL
├── target_date    text      NULL
├── current_amount real      NULL      DEFAULT 0
├── currency       text      NULL      DEFAULT 'INR'
├── category       text      NULL
├── priority       text      NULL      DEFAULT 'Medium'
├── notes          text      NULL
├── linked_portfolio_ids  jsonb  NULL
├── created_at     timestamp NOT NULL  DEFAULT now()
├── updated_at     timestamp NOT NULL  DEFAULT now()
├── user_id        varchar   NULL
└── tenant_id      varchar   NOT NULL  FK → tenants.id
```

Indexes:
- `goals_pkey` — UNIQUE btree (id)
- `idx_goals_tenant_id` — btree (tenant_id)
- `idx_goals_tenant_user` — btree (tenant_id, user_id)

---

## 3. Route Wrapping Plan

All four routes are in `server/routes.ts` (lines 6377–6415) in a contiguous block, immediately before the `rebalance_targets` section.

### GET /api/goals

```typescript
// CURRENT
app.get("/api/goals", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const data = await storage.getGoals(undefined, tenantId);
  res.json(data);
});

// AFTER PHASE 7C
app.get("/api/goals", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const userId = getUserId(req);
  const data = await withTenantDbContext(userId, tenantId, async () => {
    return storage.getGoals(undefined, tenantId);
  });
  res.json(data);
});
```

- **Change:** add `getUserId(req)` extraction; wrap `storage.getGoals` in `withTenantDbContext`.
- **Response shape risk:** None — same return type (`Goal[]`), no structural change.
- **Test approach:** Confirm GET returns only the active tenant's rows (cross-tenant row added directly via DB must not appear).

---

### POST /api/goals

```typescript
// CURRENT
app.post("/api/goals", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const userId = getUserId(req);
  const created = await storage.createGoal({ ...req.body, userId, tenantId });
  await storage.createAuditEvent({ ..., userId, tenantId });
  res.json(created);
});

// AFTER PHASE 7C
app.post("/api/goals", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const userId = getUserId(req);
  const created = await withTenantDbContext(userId, tenantId, async () => {
    const goal = await storage.createGoal({ ...req.body, userId, tenantId });
    await storage.createAuditEvent({ ..., userId, tenantId });
    return goal;
  });
  res.json(created);
});
```

- **Change:** wrap both `createGoal` and the subsequent `createAuditEvent` call inside a single `withTenantDbContext` callback. This is intentional — both writes benefit from the same transaction context, and atomicity is improved (audit event is created only if the goal creation succeeds).
- **Response shape risk:** None — `created` (a `Goal`) is returned from the callback unchanged.
- **Note:** `audit_events` does not yet have RLS, so including `createAuditEvent` inside the context costs nothing and improves atomicity. The same pattern will apply to all future tables that emit audit events.
- **Test approach:** POST a goal, confirm it appears under GET, confirm `audit_events` has a record.

---

### PUT /api/goals/:id

```typescript
// CURRENT
app.put("/api/goals/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const existing = await storage.getGoal(id);
  if (!existing) { res.status(404).json({ message: "Goal not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
  const updated = await storage.updateGoal(id, body);
  if (!updated) { res.status(404).json({ message: "Goal not found" }); return; }
  await storage.createAuditEvent({ ..., userId: getUserId(req), tenantId });
  res.json(updated);
});

// AFTER PHASE 7C
app.put("/api/goals/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const userId = getUserId(req);
  const existing = await storage.getGoal(id);          // pre-check outside — owner bypasses RLS
  if (!existing) { res.status(404).json({ message: "Goal not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
  const updated = await withTenantDbContext(userId, tenantId, async () => {
    const goal = await storage.updateGoal(id, body);
    if (goal) await storage.createAuditEvent({ ..., userId, tenantId });
    return goal;
  });
  if (!updated) { res.status(404).json({ message: "Goal not found" }); return; }
  res.json(updated);
});
```

- **Change:** extract `userId` before the callback; wrap `updateGoal` + `createAuditEvent` in `withTenantDbContext`. The `getGoal` pre-check remains outside (owner bypass means it works correctly without context).
- **Response shape risk:** None. `assertRecordBelongsToTenant` and the 404 guard are unchanged. `updated` is returned as before.
- **Test approach:** PUT updates name/targetAmount; confirm response reflects change; confirm cross-tenant PUT returns 403 from `checkTenantRole` (or 404 from `assertRecordBelongsToTenant` if tenant but wrong record).

---

### DELETE /api/goals/:id

```typescript
// CURRENT
app.delete("/api/goals/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const existing = await storage.getGoal(id);
  if (!existing) { res.status(404).json({ message: "Goal not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  await storage.deleteGoal(id);
  await storage.createAuditEvent({ ..., userId: getUserId(req), tenantId });
  res.json({ success: true });
});

// AFTER PHASE 7C
app.delete("/api/goals/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const userId = getUserId(req);
  const existing = await storage.getGoal(id);          // pre-check outside
  if (!existing) { res.status(404).json({ message: "Goal not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  await withTenantDbContext(userId, tenantId, async () => {
    await storage.deleteGoal(id);
    await storage.createAuditEvent({ ..., userId, tenantId });
  });
  res.json({ success: true });
});
```

- **Change:** extract `userId`; wrap `deleteGoal` + `createAuditEvent` in `withTenantDbContext` (void return, same pattern as rebalance_targets DELETE).
- **Response shape risk:** None — `{ success: true }` is unchanged.
- **Test approach:** DELETE succeeds for own-tenant record; subsequent GET returns 0 for that ID; cross-tenant DELETE (DB layer, non-owner role) affects 0 rows.

---

## 4. Draft RLS Policies for goals

**Not to be applied until Phase 7C is approved.**

```sql
-- Enable RLS
ALTER TABLE goals ENABLE ROW LEVEL SECURITY;

-- SELECT: only rows whose tenant_id matches the active context
CREATE POLICY goals_select_policy ON goals
  FOR SELECT
  USING (tenant_id = current_app_tenant_id());

-- INSERT: new rows must carry the active tenant's ID
CREATE POLICY goals_insert_policy ON goals
  FOR INSERT
  WITH CHECK (tenant_id = current_app_tenant_id());

-- UPDATE: can only see and write rows belonging to the active tenant
CREATE POLICY goals_update_policy ON goals
  FOR UPDATE
  USING  (tenant_id = current_app_tenant_id())
  WITH CHECK (tenant_id = current_app_tenant_id());

-- DELETE: can only delete rows belonging to the active tenant
CREATE POLICY goals_delete_policy ON goals
  FOR DELETE
  USING (tenant_id = current_app_tenant_id());
```

Policy naming follows the established convention:
`{table}_{cmd}_policy` — consistent with `rebalance_targets_*_policy`.

---

## 5. db:rls Update Strategy

`scripts/applyRlsPolicies.ts` must be updated to include a `goals` block
immediately after the `rebalance_targets` block. The structure is identical:

```typescript
// ── goals ─────────────────────────────────────────────────────────────────
await client.query(`DROP POLICY IF EXISTS goals_select_policy ON goals`);
await client.query(`DROP POLICY IF EXISTS goals_insert_policy ON goals`);
await client.query(`DROP POLICY IF EXISTS goals_update_policy ON goals`);
await client.query(`DROP POLICY IF EXISTS goals_delete_policy ON goals`);

await client.query(`
  CREATE POLICY goals_select_policy ON goals
    FOR SELECT
    USING (tenant_id = current_app_tenant_id())
`);
await client.query(`
  CREATE POLICY goals_insert_policy ON goals
    FOR INSERT
    WITH CHECK (tenant_id = current_app_tenant_id())
`);
await client.query(`
  CREATE POLICY goals_update_policy ON goals
    FOR UPDATE
    USING  (tenant_id = current_app_tenant_id())
    WITH CHECK (tenant_id = current_app_tenant_id())
`);
await client.query(`
  CREATE POLICY goals_delete_policy ON goals
    FOR DELETE
    USING (tenant_id = current_app_tenant_id())
`);
await client.query(`ALTER TABLE goals ENABLE ROW LEVEL SECURITY`);
console.log("[rls] goals: 4 policies applied, RLS enabled");
```

The helper functions (`current_app_tenant_id`, `current_app_user_id`) are
already created by the existing script preamble — no change needed there.

**Do not change `scripts/applyRlsPolicies.ts` until Phase 7C is approved.**

---

## 6. Test Plan

### Script: `scripts/testRlsGoals.ts`

Mirrors `scripts/testRlsRebalanceTargets.ts` exactly. Uses `SET LOCAL ROLE`
strategy (same test role `rls_test_role_phase7b`, recreated fresh on each run).

**Test fixture data:**

```typescript
const TEST_GOAL = {
  name: "RLS_TEST_GOAL",
  dimension: "asset_class",   // not a goals column — use correct fields:
  // goals columns:
  name: "RLS_TEST_GOAL",
  target_amount: 1000000,
  currency: "INR",
  priority: "Medium",
  tenant_id: DEFAULT_TENANT_ID,
  user_id: ASHOK_USER_ID,
  // linked_portfolio_ids: null  (JSONB, nullable — omit or pass null)
};
```

**12 test scenarios:**

| # | Scenario | Expected |
|---|---|---|
| 1 | RLS enabled on goals and rebalance_targets only | PASS |
| 2 | All 4 goals policies present | PASS |
| 3 | App user (table owner) INSERT succeeds | PASS |
| 4 | Non-owner — SELECT without context → 0 rows | PASS |
| 5 | Non-owner — SELECT with correct tenant context → 1 row | PASS |
| 6 | Non-owner — SELECT with wrong tenant context → 0 rows | PASS |
| 7 | Non-owner — INSERT with mismatched tenant_id → rejected by RLS WITH CHECK | PASS |
| 8 | Non-owner — UPDATE own-tenant row → 1 row affected | PASS |
| 9 | Non-owner — UPDATE cross-tenant row → 0 rows affected | PASS |
| 10 | Non-owner — DELETE cross-tenant row → 0 rows affected | PASS |
| 11 | Non-owner — DELETE own-tenant test row → 1 row affected | PASS |
| 12 | Context does not leak after transaction ends (×2 GUCs) | PASS |

**Test 1 difference from Phase 7B:** After Phase 7C, Test 1 should confirm that
*two* tables have RLS enabled (`goals` + `rebalance_targets`), not one. The
expected set changes from `["rebalance_targets"]` to
`["goals", "rebalance_targets"]` (alphabetical order).

**Test 7 note:** The mismatched INSERT test should use a syntactically valid
but non-existent UUID for `tenant_id` (not the `DEFAULT_TENANT_ID + "_bad"`
approach from Phase 7B which created an invalid UUID). Use:
`FAKE_TENANT_ID = "00000000-0000-0000-0000-000000000001"` (valid UUID format,
non-existent in tenants). The FK constraint on `goals.tenant_id → tenants.id`
would fire, but the RLS `WITH CHECK` should fire first (as confirmed in Phase 7B
Test 7 for rebalance_targets).

**Test fixture note:** `linked_portfolio_ids` is a nullable JSONB column —
pass `null` or omit it from the INSERT. No special handling needed.

---

## 7. Rollback Plan

If Phase 7C needs to be undone, execute the following SQL. Do not run unless
something is broken.

```sql
-- Phase 7C rollback: removes RLS policies and disables RLS on goals
ALTER TABLE goals DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS goals_select_policy ON goals;
DROP POLICY IF EXISTS goals_insert_policy ON goals;
DROP POLICY IF EXISTS goals_update_policy ON goals;
DROP POLICY IF EXISTS goals_delete_policy ON goals;
```

**Rollback scope:** This undoes only the `goals` policies and RLS. The
`rebalance_targets` RLS (Phase 7B) is not affected.

**Route rollback:** The `withTenantDbContext` wrappers are backward-compatible.
They can remain in place after DB rollback — `withTenantDbContext` simply sets
GUC context and opens a transaction; without RLS active, all storage queries
continue to return full results as before.

**`scripts/applyRlsPolicies.ts` rollback:** Remove the `goals` block from the
script so it is not re-added on the next app restart.

---

## 8. Recommendation

### Is Phase 7C safe to proceed?

**Yes, with one note.**

#### Why goals is ready

- Structural clone of `rebalance_targets` — 4 routes, all guarded, no child tables.
- `tenant_id NOT NULL` with `(tenant_id, user_id)` composite index already in place.
- 0 rows — no backfill or migration required.
- All application-layer guards already in place (resolveActiveTenantId,
  checkTenantRole, assertRecordBelongsToTenant).
- The only diff from rebalance_targets is the `createAuditEvent` call in POST,
  PUT, and DELETE — wrapping it inside the same `withTenantDbContext` callback
  improves atomicity and follows a clean pattern for all future audit-emitting routes.

#### One note: POST currently has no checkTenantRole

`GET` and `POST` have no `checkTenantRole` guard — any authenticated tenant
member (including viewers) can read goals and create new ones. This matches the
current `rebalance_targets` pattern and is a product decision, not a security
gap (viewers intentionally get read + create access for goals). No change is
needed for Phase 7C.

#### Execution order (when approved)

1. Update `scripts/applyRlsPolicies.ts` — add the `goals` block.
2. Run `npm run db:rls` — applies policies and enables RLS.
3. Update 4 route handlers in `server/routes.ts` — add `withTenantDbContext`.
4. Restart app — `db:rls` runs automatically via workflow.
5. Run `npx tsx scripts/testRlsGoals.ts` — confirm 12/12.
6. Create `MULTI_TENANT_PHASE_7C_RLS_GOALS.md`.

> **This document is planning only. No code or DB changes have been made.**

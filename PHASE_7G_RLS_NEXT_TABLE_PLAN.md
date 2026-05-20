# Phase 7G — RLS next-table plan

**Date:** 2026-05-20
**Status:** PLANNING ONLY — no code changed, no RLS enabled
**Current RLS tables:** decisions, goals, notes, rebalance_targets, watchlist (5)

---

## Candidate Tables Analysed

### 1. triggers

| Property | Value |
|---|---|
| Rows | 0 |
| Null tenant_id | 0 |
| tenant_id nullable | NO (NOT NULL) |
| FK to tenants | ✓ (`tenant_id → tenants.id`) |
| FK to companies | ✓ (`company_id → companies.id`) |
| user_id column | YES (nullable) |
| Indexes | `triggers_pkey`, `idx_triggers_tenant_id`, `idx_triggers_tenant_company` |
| RLS enabled | NO |

**Schema:** `id, company_id, condition_text, rationale, trigger_type, review_date, user_id, tenant_id`

#### Storage methods

| Method | Query | Tenant-aware? |
|---|---|---|
| `getTriggersByCompany(companyId)` | `WHERE company_id = $1` | **NO — missing tenant filter** |
| `createTrigger(trigger)` | `INSERT` | tenantId stamped at route level |
| `updateTrigger(id, data)` | `WHERE id = $1` | **NO — no tenant check** |
| `deleteTrigger(id)` | `WHERE id = $1` | **NO — no tenant check** |
| `getTrigger(id)` | — | **DOES NOT EXIST** — needed for PATCH/DELETE pre-check |

#### Routes (lines 2115–2137)

| Route | Auth | Role check | Ownership check | withTenantDbContext |
|---|---|---|---|---|
| `GET /api/companies/:id/triggers` | **NONE** | **NONE** | **NONE** | **NONE** |
| `POST /api/companies/:id/triggers` | `resolveActiveTenantId` ✓ | `checkTenantRole` (missing `await`) | n/a | **NONE** |
| `PATCH /api/triggers/:id` | **NONE** | **NONE** | **NONE** | **NONE** |
| `DELETE /api/triggers/:id` | **NONE** | **NONE** | **NONE** | **NONE** |

#### Critical gaps
- `GET`, `PATCH`, `DELETE` have **zero authentication or tenant resolution**.
- `POST` has `checkTenantRole` without `await` — role check silently returns a Promise object (truthy), never actually blocks.
- `getTriggersByCompany` fetches all tenants' triggers for a company with no tenant filter.
- No `getTrigger(id)` single-row getter — needed to implement the ownership pre-check pattern used by decisions.

---

### 2. catalysts

| Property | Value |
|---|---|
| Rows | 0 |
| Null tenant_id | 0 |
| tenant_id nullable | NO (NOT NULL) |
| FK to tenants | ✓ |
| FK to companies | ✓ |
| user_id column | YES (nullable) |
| Indexes | `catalysts_pkey`, `idx_catalysts_tenant_id`, `idx_catalysts_tenant_company` |
| RLS enabled | NO |

**Schema:** `id, company_id, date, description, expected_impact, confidence, status, user_id, tenant_id`

#### Storage methods

| Method | Query | Tenant-aware? |
|---|---|---|
| `getCatalystsByCompany(companyId)` | `WHERE company_id = $1` | **NO — missing tenant filter** |
| `createCatalyst(catalyst)` | `INSERT` | tenantId stamped at route level |
| `updateCatalyst(id, data)` | `WHERE id = $1` | **NO — no tenant check** |
| `deleteCatalyst(id)` | `WHERE id = $1` | **NO — no tenant check** |

No `getCatalyst(id)` getter either — same gap as triggers.

#### Routes (lines 2090–2112)

| Route | Auth | Role check | Ownership check | withTenantDbContext |
|---|---|---|---|---|
| `GET /api/companies/:id/catalysts` | **NONE** | **NONE** | **NONE** | **NONE** |
| `POST /api/companies/:id/catalysts` | `resolveActiveTenantId` ✓ | `checkTenantRole` (missing `await`) | n/a | **NONE** |
| `PATCH /api/catalysts/:id` | **NONE** | **NONE** | **NONE** | **NONE** |
| `DELETE /api/catalysts/:id` | **NONE** | **NONE** | **NONE** | **NONE** |

Identical gap profile to triggers. Same pre-work required.

---

### 3. peers

| Property | Value |
|---|---|
| Rows | **15** (all TENANT_A = 48066410-…) |
| Null tenant_id | 0 |
| tenant_id nullable | NO (NOT NULL) |
| FK to tenants | ✓ |
| FK to companies | ✓ |
| user_id column | **NO** |
| Indexes | `peers_pkey`, `idx_peers_tenant_id`, `idx_peers_tenant_company` |
| RLS enabled | NO |

**Schema:** `id, company_id, peer_name, peer_ticker, tenant_id`

No `user_id` column — no `getUserId(req)` needed in create/update.

#### Storage methods

| Method | Query | Tenant-aware? |
|---|---|---|
| `getPeersByCompany(companyId)` | `WHERE company_id = $1` | **NO — missing tenant filter** |
| `createPeer(peer)` | `INSERT` | tenantId stamped at route level |
| `updatePeer(id, data)` | `WHERE id = $1` | **NO — no tenant check** |
| `deletePeer(id)` | `WHERE id = $1` | **NO — no tenant check** |

No `getPeer(id)` getter.

#### Routes

| Route | Auth | Notes |
|---|---|---|
| `GET /api/companies/:id/peers` (line 2464) | **NONE** | no tenant filter |
| `POST /api/companies/:id/peers` (line 2469) | `resolveActiveTenantId` ✓ | `checkTenantRole` missing `await`; Yahoo Finance lookup inside route |
| `DELETE /api/peers/:id` (line 2498) | **NONE** | completely open |
| `GET /api/companies/:id/peer-comps` (line 2504) | **NONE** | Calls `getPeersByCompany(companyId)` with no tenant filter, then fetches Yahoo Finance data and `updatePeer` for ticker resolution — cross-tenant update risk |
| `GET /api/companies/:id/screener-peers` (line 2359) | none | **Does not use peers table** — external data only, no risk |

`peer-comps` is a significant complication: it reads peers without a tenant filter and silently calls `updatePeer` to cache ticker resolutions, which could update a row from another tenant's set.

Additional complexity:
- 15 live rows (data migration validation needed — all belong to TENANT_A so no cross-tenant contamination, but extra caution warranted).
- `peer-comps` is a second major route touching the table that needs separate analysis before RLS.

---

## Candidate Comparison

| Criterion | triggers | catalysts | peers |
|---|---|---|---|
| Row count | 0 | 0 | **15 live rows** |
| Pre-work scope | Medium | Medium | **Large** (peer-comps complication) |
| Secondary routes | None | None | peer-comps (reads + silently updates) |
| user_id present | Yes | Yes | No (simpler) |
| GET route has auth | **No** | **No** | **No** |
| PATCH/DELETE have auth | **No** | **No** | DELETE has no auth |
| `checkTenantRole` missing `await` | Yes (POST) | Yes (POST) | Yes (POST) |
| Single-row getter exists | No | No | No |
| Data migration risk | None | None | Low (all one tenant) |
| Extra complexity | None | None | peer-comps + Yahoo calls |

**triggers and catalysts are equally sized problems.** triggers is recommended as the next pilot table because:
1. 0 rows — no data-at-rest risk.
2. Clean 4-route block with no secondary routes or external API calls inside the route logic.
3. The same shape as decisions (`id, company_id, user_id, tenant_id`) — the pre-work and test patterns can be copied directly.
4. `catalysts` has the extra `status` field and is slightly more schema-distinct; saving it as a natural Phase 7H candidate after triggers is proven.

---

## Recommended Table: `triggers`

---

## Storage/Query Correctness Issues (triggers)

| Issue | Details | Severity |
|---|---|---|
| `getTriggersByCompany` has no tenant filter | Returns all tenants' triggers for a company | **High** — same as the decisions pre-work bug |
| No `getTrigger(id)` getter | Cannot implement the PATCH/DELETE ownership pre-check without it | **High** — must add before pre-work can start |
| `PATCH` and `DELETE` have no auth whatsoever | Any authenticated or unauthenticated caller can modify or delete any trigger | **Critical** |
| `POST` `checkTenantRole` missing `await` | The Promise is always truthy — role check never fires | **High** |
| `updateTrigger` / `deleteTrigger` have no tenant condition | Even with correct route auth, the storage operations would act on row by PK only | Medium (mitigated by `assertRecordBelongsToTenant` pre-check, but not yet present) |

---

## Required Pre-work (Phase 7G pre-work)

All items below must be completed and tested before RLS is enabled on triggers.

### Storage changes

1. **Add `getTrigger(id)`** to the IStorage interface and DatabaseStorage implementation:
   ```typescript
   async getTrigger(id: string): Promise<Trigger | undefined> {
     const [row] = await db.select().from(triggers).where(eq(triggers.id, id));
     return row;
   }
   ```

2. **Fix `getTriggersByCompany`** to require `tenantId`:
   ```typescript
   // Before
   async getTriggersByCompany(companyId: string): Promise<Trigger[]> {
     return db.select().from(triggers).where(eq(triggers.companyId, companyId));
   }

   // After
   async getTriggersByCompany(companyId: string, tenantId: string): Promise<Trigger[]> {
     return db.select().from(triggers)
       .where(and(eq(triggers.companyId, companyId), eq(triggers.tenantId, tenantId)));
   }
   ```

### Route changes

#### GET /api/companies/:id/triggers
```typescript
// Before
app.get("/api/companies/:id/triggers", async (req, res) => {
  const data = await storage.getTriggersByCompany(param(req, "id"));
  res.json(data);
});

// After
app.get("/api/companies/:id/triggers", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const userId = getUserId(req);
  const data = await withTenantDbContext(userId, tenantId, async () => {
    return storage.getTriggersByCompany(param(req, "id"), tenantId);
  });
  res.json(data);
});
```

#### POST /api/companies/:id/triggers
```typescript
// Before — missing await on checkTenantRole, no withTenantDbContext
app.post("/api/companies/:id/triggers", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!checkTenantRole(req, res, tenantId, "analyst")) return;   // ← no await
  const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
  const userId = getUserId(req);
  const created = await storage.createTrigger({ ...body, companyId: param(req, "id"), userId, tenantId });
  res.json(created);
});

// After
app.post("/api/companies/:id/triggers", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const userId = getUserId(req);
  const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
  const created = await withTenantDbContext(userId, tenantId, async () => {
    return storage.createTrigger({ ...body, companyId: param(req, "id"), userId, tenantId });
  });
  res.json(created);
});
```

#### PATCH /api/triggers/:id
```typescript
// Before — completely open
app.patch("/api/triggers/:id", async (req, res) => {
  const updated = await storage.updateTrigger(param(req, "id"), req.body);
  res.json(updated);
});

// After
app.patch("/api/triggers/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const userId = getUserId(req);
  const existing = await storage.getTrigger(id);
  if (!existing) { res.status(404).json({ message: "Not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
  const updated = await withTenantDbContext(userId, tenantId, async () => {
    return storage.updateTrigger(id, body);
  });
  res.json(updated);
});
```

#### DELETE /api/triggers/:id
```typescript
// Before — completely open
app.delete("/api/triggers/:id", async (req, res) => {
  await storage.deleteTrigger(param(req, "id"));
  res.json({ ok: true });
});

// After
app.delete("/api/triggers/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const userId = getUserId(req);
  const existing = await storage.getTrigger(id);
  if (!existing) { res.status(404).json({ message: "Not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  await withTenantDbContext(userId, tenantId, async () => {
    await storage.deleteTrigger(id);
  });
  res.json({ ok: true });
});
```

Response shapes are unchanged. `PATCH` returns a `Trigger | undefined`. `DELETE` returns `{ ok: true }`.

### Pre-work test: `scripts/testTriggersTenantIsolation.ts`

Verifies (without RLS) that the corrected storage layer correctly isolates triggers:

1. TENANT_A creates a trigger for company X.
2. TENANT_B creates a different trigger for the same company X.
3. `getTriggersByCompany(companyId, TENANT_A)` → only TENANT_A's trigger.
4. `getTriggersByCompany(companyId, TENANT_B)` → only TENANT_B's trigger.
5. `getTriggersByCompany(companyId, FAKE_TENANT)` → 0 rows.
6. TENANT_A and TENANT_B have distinct IDs (updateTrigger on B cannot affect A).
7. DB confirms exactly 2 rows for company X.
8. Cleanup.

---

## Draft RLS Policies (for triggers — do not apply yet)

```sql
-- SELECT: only own tenant's rows visible
CREATE POLICY triggers_select_policy ON triggers
  FOR SELECT
  USING (tenant_id = current_app_tenant_id());

-- INSERT: can only write rows whose tenant_id matches active tenant
CREATE POLICY triggers_insert_policy ON triggers
  FOR INSERT
  WITH CHECK (tenant_id = current_app_tenant_id());

-- UPDATE: can only update rows belonging to active tenant
CREATE POLICY triggers_update_policy ON triggers
  FOR UPDATE
  USING  (tenant_id = current_app_tenant_id())
  WITH CHECK (tenant_id = current_app_tenant_id());

-- DELETE: can only delete rows belonging to active tenant
CREATE POLICY triggers_delete_policy ON triggers
  FOR DELETE
  USING (tenant_id = current_app_tenant_id());

-- Enable RLS (without FORCE — owner/postgres user continues to bypass)
ALTER TABLE triggers ENABLE ROW LEVEL SECURITY;
```

`current_app_tenant_id()` is the existing SQL helper that reads
`current_setting('app.active_tenant_id', true)`.

---

## applyRlsPolicies.ts Update Plan

Append the following block after the decisions block:

```typescript
// ── triggers (Phase 7G) ───────────────────────────────────────────────────
await client.query(`DROP POLICY IF EXISTS triggers_select_policy ON triggers`);
await client.query(`DROP POLICY IF EXISTS triggers_insert_policy ON triggers`);
await client.query(`DROP POLICY IF EXISTS triggers_update_policy ON triggers`);
await client.query(`DROP POLICY IF EXISTS triggers_delete_policy ON triggers`);
await client.query(`
  CREATE POLICY triggers_select_policy ON triggers
    FOR SELECT USING (tenant_id = current_app_tenant_id())
`);
await client.query(`
  CREATE POLICY triggers_insert_policy ON triggers
    FOR INSERT WITH CHECK (tenant_id = current_app_tenant_id())
`);
await client.query(`
  CREATE POLICY triggers_update_policy ON triggers
    FOR UPDATE
    USING (tenant_id = current_app_tenant_id())
    WITH CHECK (tenant_id = current_app_tenant_id())
`);
await client.query(`
  CREATE POLICY triggers_delete_policy ON triggers
    FOR DELETE USING (tenant_id = current_app_tenant_id())
`);
await client.query(`ALTER TABLE triggers ENABLE ROW LEVEL SECURITY`);
console.log("[rls] triggers: 4 policies applied, RLS enabled");
```

---

## RLS Test Plan: `scripts/testRlsTriggers.ts`

| # | Scenario | Method |
|---|---|---|
| 1 | RLS enabled on exactly 6 tables | `pg_tables WHERE rowsecurity=true` |
| 2 | All 4 triggers policies exist | `pg_policies WHERE tablename='triggers'` |
| 3 | Owner INSERT bypasses RLS | `pool.query` (postgres user) |
| 4 | Non-owner SELECT without context → 0 rows | `SET LOCAL ROLE rls_test_role_phase7g` |
| 5 | Non-owner SELECT with correct context → 1 row | `set_config('app.active_tenant_id', TENANT_A)` |
| 6 | Non-owner SELECT with wrong context → 0 rows | `set_config('app.active_tenant_id', FAKE_TENANT)` |
| 7 | Non-owner INSERT with mismatched tenant_id → rejected | `SAVEPOINT sp7` + expect error |
| 8 | Non-owner UPDATE own-tenant row → succeeds | 1 row affected |
| 9 | Non-owner UPDATE cross-tenant row → 0 rows | RLS USING |
| 10 | Non-owner DELETE cross-tenant row → 0 rows | RLS USING |
| 11 | Non-owner DELETE own-tenant row → 1 row | cleanup |
| 12 | Two tenants, same company, separate rows confirmed | direct `pool.query` |
| 13a | `app.active_tenant_id` empty outside transaction | fresh connection |
| 13b | `app.current_user_id` empty outside transaction | fresh connection |

Same structure as `testRlsDecisions.ts`. Uses `rls_test_role_phase7g` (created and dropped in test). Uses TENANT_B (`00000000-0000-0000-0000-000000000004`) inserted temporarily for FK, removed at cleanup.

---

## Rollback SQL (triggers — do not execute unless broken)

```sql
ALTER TABLE triggers DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS triggers_select_policy ON triggers;
DROP POLICY IF EXISTS triggers_insert_policy ON triggers;
DROP POLICY IF EXISTS triggers_update_policy ON triggers;
DROP POLICY IF EXISTS triggers_delete_policy ON triggers;
```

---

## Phasing

| Phase | Scope | Status |
|---|---|---|
| 7G pre-work | Add `getTrigger(id)`, fix `getTriggersByCompany`, fix all 4 routes (auth + `withTenantDbContext`), fix `await` on `checkTenantRole`, create `testTriggersTenantIsolation.ts` | **Not started** |
| 7G RLS | Append triggers block to `applyRlsPolicies.ts`, create `testRlsTriggers.ts`, confirm 14/14 PASS | **Not started** |
| 7H candidates | catalysts (same pre-work template as triggers), then peers (peer-comps route needs separate analysis) | Deferred |

---

## Recommendation

**Proceed with Phase 7G pre-work on `triggers`.**

Pre-work is required before RLS can be enabled. The gaps on PATCH and DELETE
(completely unauthenticated routes) are correctness bugs independent of RLS and
should be fixed regardless. The missing `await` on `checkTenantRole` in POST
is also a standalone bug.

After pre-work passes `testTriggersTenantIsolation.ts`, proceed to Phase 7G RLS
implementation with `testRlsTriggers.ts`.

`catalysts` should follow as Phase 7H — identical pre-work template, deferred
only to keep one table in flight at a time.

`peers` should be deferred until after catalysts because of the `peer-comps`
route complexity (reads + silent `updatePeer` calls inside a route with no
tenant context).

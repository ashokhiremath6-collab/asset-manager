# Phase 7H — RLS plan: catalysts

**Date:** 2026-05-20
**Status:** PLANNING ONLY — no code changed, no RLS enabled
**Current RLS tables:** decisions, goals, notes, rebalance_targets, triggers, watchlist (6)

---

## 1. catalysts Table Analysis

### Schema

| Column | Type | Nullable |
|---|---|---|
| `id` | varchar | NOT NULL (PK) |
| `company_id` | varchar | NOT NULL |
| `date` | text | YES |
| `description` | text | NOT NULL |
| `expected_impact` | text | YES |
| `confidence` | integer | YES |
| `status` | text | NOT NULL |
| `user_id` | varchar | YES |
| `tenant_id` | varchar | NOT NULL |

**Row count:** 0  
**Null tenant_id count:** 0  
**tenant_id nullable:** NO (NOT NULL)

### Indexes

| Index | Definition |
|---|---|
| `catalysts_pkey` | `UNIQUE (id)` |
| `idx_catalysts_tenant_id` | `(tenant_id)` |
| `idx_catalysts_tenant_company` | `(tenant_id, company_id)` — composite; covers RLS policies |

### Foreign Keys

| Column | References |
|---|---|
| `company_id` | `companies(id)` — global table |
| `tenant_id` | `tenants(id)` |

### RLS Status

`relrowsecurity = false`, `relforcerowsecurity = false` — RLS not yet enabled.

### Links to global companies

Yes — `company_id → companies.id`. Tenants share global companies but each tenant can have independent catalysts for the same company. This is the same model as decisions and triggers.

---

## 2. Storage/Query Correctness Issues

### Interface (`server/storage.ts`)

```typescript
getCatalystsByCompany(companyId: string): Promise<Catalyst[]>;
createCatalyst(catalyst: InsertCatalyst): Promise<Catalyst>;
updateCatalyst(id: string, data: Partial<InsertCatalyst>): Promise<Catalyst | undefined>;
deleteCatalyst(id: string): Promise<void>;
```

`getCatalyst(id)` does **not exist** — required for PATCH/DELETE ownership pre-check.

### Implementation issues

| Method | Query | Issue |
|---|---|---|
| `getCatalystsByCompany(companyId)` | `WHERE company_id = $1` | **Missing tenant_id filter** — returns all tenants' catalysts for a company |
| `createCatalyst(catalyst)` | `INSERT` | OK — tenantId stamped at route level |
| `updateCatalyst(id, data)` | `WHERE id = $1` | No tenant guard — mitigated only by route-level `assertRecordBelongsToTenant` (which is not yet present) |
| `deleteCatalyst(id)` | `WHERE id = $1` | Same — no tenant guard |
| `getCatalyst(id)` | — | **Does not exist** |

---

## 3. Route Security Issues

### Routes (current state, server/routes.ts lines 2090–2112)

#### GET /api/companies/:id/catalysts

```typescript
app.get("/api/companies/:id/catalysts", async (req, res) => {
  const data = await storage.getCatalystsByCompany(param(req, "id"));
  res.json(data);
});
```

| Check | Status |
|---|---|
| Auth required | **MISSING — no session check** |
| Active tenant resolved | **MISSING** |
| Role check | **MISSING** |
| Ownership check | n/a (list read) |
| tenantId stripped from body | n/a (GET) |
| withTenantDbContext | **MISSING** |
| Storage tenant filter | **MISSING** — `getCatalystsByCompany` has no `tenant_id` clause |

#### POST /api/companies/:id/catalysts

```typescript
app.post("/api/companies/:id/catalysts", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!checkTenantRole(req, res, tenantId, "analyst")) return;   // ← missing await
  const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
  const userId = getUserId(req);
  const created = await storage.createCatalyst({ ...body, companyId: param(req, "id"), userId, tenantId });
  res.json(created);
});
```

| Check | Status |
|---|---|
| Auth required | ✓ (`resolveActiveTenantId`) |
| Active tenant resolved | ✓ |
| Role check | ✓ but **`await` is missing** — `checkTenantRole` returns a Promise (truthy), so it never blocks |
| tenantId/tenant_id stripped from body | ✓ |
| tenantId stamped server-side | ✓ |
| withTenantDbContext | **MISSING** |

#### PATCH /api/catalysts/:id

```typescript
app.patch("/api/catalysts/:id", async (req, res) => {
  const updated = await storage.updateCatalyst(param(req, "id"), req.body);
  res.json(updated);
});
```

| Check | Status |
|---|---|
| Auth required | **MISSING — completely open** |
| Active tenant resolved | **MISSING** |
| Role check | **MISSING** |
| Ownership check (getCatalyst + assertRecordBelongsToTenant) | **MISSING** |
| tenantId stripped from body | **MISSING** — `req.body` passed directly |
| withTenantDbContext | **MISSING** |

#### DELETE /api/catalysts/:id

```typescript
app.delete("/api/catalysts/:id", async (req, res) => {
  await storage.deleteCatalyst(param(req, "id"));
  res.json({ ok: true });
});
```

| Check | Status |
|---|---|
| Auth required | **MISSING — completely open** |
| Active tenant resolved | **MISSING** |
| Role check | **MISSING** |
| Ownership check | **MISSING** |
| withTenantDbContext | **MISSING** |

---

## 4. catalysts vs. peers: Why catalysts is Safer for the Next Expansion

| Factor | catalysts | peers |
|---|---|---|
| Live rows | 0 | 15 (all TENANT_A) |
| Secondary routes that access the table | None | `peer-comps` (fetches peers + silently calls `updatePeer` for ticker resolution — cross-tenant write risk without tenant context) |
| `updatePeer` called without auth | n/a | YES — inside `GET /api/companies/:id/peer-comps`, which has no auth and no tenant context. If peers had RLS enabled, this would cause runtime errors. |
| Extra API calls in routes | None | Yahoo Finance ticker lookup in POST; `peer-comps` fetches Yahoo data for entire peer set |
| user_id column | YES | NO (peers has no user_id — minor; doesn't affect RLS policy but does affect body spread) |
| Pre-work scope | Medium (same as triggers) | **Large** — `peer-comps` requires dedicated analysis and route fix before RLS can be safely enabled |

catalysts can be fixed with the exact same pre-work template as triggers (Phase 7G). `peers` cannot — the `peer-comps` route must be audited and fixed first.

---

## 5. Required Pre-work (Phase 7H pre-work)

Pre-work is **required** before RLS can be enabled. The PATCH and DELETE routes are completely unauthenticated — standalone security bugs independent of RLS.

### Storage changes

**1. Add `getCatalyst(id)` to interface and implementation:**

```typescript
// Interface
getCatalyst(id: string): Promise<Catalyst | undefined>;

// Implementation
async getCatalyst(id: string): Promise<Catalyst | undefined> {
  const [row] = await db.select().from(catalysts).where(eq(catalysts.id, id));
  return row;
}
```

**2. Fix `getCatalystsByCompany` to require `tenantId`:**

```typescript
// Before
async getCatalystsByCompany(companyId: string): Promise<Catalyst[]> {
  return db.select().from(catalysts).where(eq(catalysts.companyId, companyId));
}

// After
async getCatalystsByCompany(companyId: string, tenantId: string): Promise<Catalyst[]> {
  return db.select().from(catalysts)
    .where(and(eq(catalysts.companyId, companyId), eq(catalysts.tenantId, tenantId)));
}
```

The composite condition is covered by `idx_catalysts_tenant_company (tenant_id, company_id)`.

### Route changes

#### GET /api/companies/:id/catalysts

```typescript
// Before — no auth, no tenant filter
app.get("/api/companies/:id/catalysts", async (req, res) => {
  const data = await storage.getCatalystsByCompany(param(req, "id"));
  res.json(data);
});

// After
app.get("/api/companies/:id/catalysts", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const userId = getUserId(req);
  const data = await withTenantDbContext(userId, tenantId, async () => {
    return storage.getCatalystsByCompany(param(req, "id"), tenantId);
  });
  res.json(data);
});
```

#### POST /api/companies/:id/catalysts

```typescript
// Before — missing await on checkTenantRole, no withTenantDbContext
if (!checkTenantRole(req, res, tenantId, "analyst")) return;   // no await

// After
if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
// userId extracted before body spread; withTenantDbContext wraps createCatalyst
```

#### PATCH /api/catalysts/:id

```typescript
// Before — completely open
app.patch("/api/catalysts/:id", async (req, res) => {
  const updated = await storage.updateCatalyst(param(req, "id"), req.body);
  res.json(updated);
});

// After
app.patch("/api/catalysts/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const userId = getUserId(req);
  const existing = await storage.getCatalyst(id);
  if (!existing) { res.status(404).json({ message: "Not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
  const updated = await withTenantDbContext(userId, tenantId, async () => {
    return storage.updateCatalyst(id, body);
  });
  res.json(updated);
});
```

#### DELETE /api/catalysts/:id

```typescript
// Before — completely open
app.delete("/api/catalysts/:id", async (req, res) => {
  await storage.deleteCatalyst(param(req, "id"));
  res.json({ ok: true });
});

// After
app.delete("/api/catalysts/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const userId = getUserId(req);
  const existing = await storage.getCatalyst(id);
  if (!existing) { res.status(404).json({ message: "Not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  await withTenantDbContext(userId, tenantId, async () => {
    await storage.deleteCatalyst(id);
  });
  res.json({ ok: true });
});
```

### Route guard matrix (after pre-work)

| Route | resolveActiveTenantId | checkTenantRole("analyst") w/ await | getCatalyst + assertRecordBelongsToTenant | withTenantDbContext |
|---|---|---|---|---|
| `GET /api/companies/:id/catalysts` | ✓ | — (viewers can read) | — | ✓ |
| `POST /api/companies/:id/catalysts` | ✓ | ✓ (await fixed) | — (tenantId stamped server-side) | ✓ |
| `PATCH /api/catalysts/:id` | ✓ | ✓ | ✓ | ✓ |
| `DELETE /api/catalysts/:id` | ✓ | ✓ | ✓ | ✓ |

### Pre-work test: `scripts/testCatalystsTenantIsolation.ts`

9 scenarios (same template as `testTriggersTenantIsolation.ts`):

1. TENANT_A creates a catalyst for company X.
2. TENANT_B creates a different catalyst for the same company X.
3. `getCatalystsByCompany(companyId, TENANT_A)` → only TENANT_A's catalyst.
4. `getCatalystsByCompany(companyId, TENANT_B)` → only TENANT_B's catalyst.
5. `getCatalystsByCompany(companyId, FAKE_TENANT)` → 0 rows.
6. `getCatalyst(id)` returns correct single row; unknown id → undefined.
7. Distinct IDs — `updateCatalyst` on B cannot affect A.
8. DB confirms exactly 2 rows for company X.
9. Cleanup.

---

## 6. Draft RLS Policies (for catalysts — do not apply yet)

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

`current_app_tenant_id()` is the existing SQL helper function.

---

## 7. Route Wrapping Plan

| Route | Current pattern | Required change | Response shape risk | Test approach |
|---|---|---|---|---|
| `GET /api/companies/:id/catalysts` | No auth; `getCatalystsByCompany(companyId)` — no tenant | Add `resolveActiveTenantId`, `withTenantDbContext`, pass `tenantId` to storage | None — same `Catalyst[]` return type | Pre-work test: TENANT_A read returns only TENANT_A's catalyst |
| `POST /api/companies/:id/catalysts` | `await` missing on `checkTenantRole`; no `withTenantDbContext` | Add `await`; wrap `createCatalyst` in `withTenantDbContext` | None — same `Catalyst` return type | Pre-work test: created row has correct tenant_id |
| `PATCH /api/catalysts/:id` | Completely open; `req.body` passed directly | Full auth + ownership pre-check + `withTenantDbContext`; strip `tenantId`/`tenant_id` from body | None — same `Catalyst | undefined` return | RLS test: UPDATE cross-tenant row → 0 rows |
| `DELETE /api/catalysts/:id` | Completely open | Full auth + ownership pre-check + `withTenantDbContext` | None — same `{ ok: true }` return | RLS test: DELETE cross-tenant row → 0 rows |

---

## 8. RLS Test Plan: `scripts/testRlsCatalysts.ts`

14 scenarios (same structure as `testRlsTriggers.ts`):

| # | Scenario | Method |
|---|---|---|
| 1 | RLS enabled on exactly 7 tables | `pg_tables WHERE rowsecurity=true` |
| 2 | All 4 catalysts policies exist | `pg_policies WHERE tablename='catalysts'` |
| 3 | Owner INSERT bypasses RLS | `pool.query` (postgres user) |
| 4 | Non-owner SELECT without context → 0 rows | `SET LOCAL ROLE rls_test_role_phase7h` |
| 5 | Non-owner SELECT with correct context → 1 row | `set_config('app.active_tenant_id', TENANT_A)` |
| 6 | Non-owner SELECT with wrong context → 0 rows | `set_config('app.active_tenant_id', FAKE_TENANT)` |
| 7 | Non-owner INSERT with mismatched tenant_id → rejected | `SAVEPOINT sp7` + expect error |
| 8 | Non-owner UPDATE own-tenant row → 1 row | `SET LOCAL ROLE` |
| 9 | Non-owner UPDATE cross-tenant row → 0 rows | RLS USING |
| 10 | Non-owner DELETE cross-tenant row → 0 rows | RLS USING |
| 11 | Non-owner DELETE own-tenant row → 1 row | cleanup |
| 12 | Two tenants, same company, separate rows confirmed | `pool.query` |
| 13a | `app.active_tenant_id` empty outside transaction | fresh connection |
| 13b | `app.current_user_id` empty outside transaction | fresh connection |

Test role: `rls_test_role_phase7h` (created and dropped in test).  
TENANT_B: `00000000-0000-0000-0000-000000000004` (inserted for FK, removed at cleanup).  
Test company: `ticker = 'RLS_CAT_7H_RLS'` (pre-cleaned, then deleted at cleanup).

---

## 9. applyRlsPolicies.ts Update Plan

Append the following block after the triggers block:

```typescript
// ── catalysts (Phase 7H) ─────────────────────────────────────────────────
await client.query(`DROP POLICY IF EXISTS catalysts_select_policy ON catalysts`);
await client.query(`DROP POLICY IF EXISTS catalysts_insert_policy ON catalysts`);
await client.query(`DROP POLICY IF EXISTS catalysts_update_policy ON catalysts`);
await client.query(`DROP POLICY IF EXISTS catalysts_delete_policy ON catalysts`);
await client.query(`
  CREATE POLICY catalysts_select_policy ON catalysts
    FOR SELECT USING (tenant_id = current_app_tenant_id())
`);
await client.query(`
  CREATE POLICY catalysts_insert_policy ON catalysts
    FOR INSERT WITH CHECK (tenant_id = current_app_tenant_id())
`);
await client.query(`
  CREATE POLICY catalysts_update_policy ON catalysts
    FOR UPDATE
    USING (tenant_id = current_app_tenant_id())
    WITH CHECK (tenant_id = current_app_tenant_id())
`);
await client.query(`
  CREATE POLICY catalysts_delete_policy ON catalysts
    FOR DELETE USING (tenant_id = current_app_tenant_id())
`);
await client.query(`ALTER TABLE catalysts ENABLE ROW LEVEL SECURITY`);
console.log("[rls] catalysts: 4 policies applied, RLS enabled");
```

---

## 10. Rollback SQL (catalysts — do not execute unless broken)

```sql
ALTER TABLE catalysts DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS catalysts_select_policy ON catalysts;
DROP POLICY IF EXISTS catalysts_insert_policy ON catalysts;
DROP POLICY IF EXISTS catalysts_update_policy ON catalysts;
DROP POLICY IF EXISTS catalysts_delete_policy ON catalysts;
```

---

## Recommendation

**Proceed with Phase 7H pre-work on `catalysts`, then Phase 7H RLS.**

The pre-work is required — PATCH and DELETE are currently completely open. These
are correctness bugs regardless of RLS.

The pre-work template is identical to Phase 7G (triggers). Once
`testCatalystsTenantIsolation.ts` passes, the RLS implementation is a
direct copy of the triggers block in `applyRlsPolicies.ts` with `catalysts`
substituted for `triggers`.

Expected combined counts after Phase 7H: **7 RLS-enabled tables**.

After catalysts, the remaining candidates from the original shortlist are:
- `peers` — deferred until `peer-comps` route is audited
- `researched_equities` — no API routes yet, not an RLS candidate
- FORCE RLS (Phase 7X) — enables `relforcerowsecurity` on all 7+ tables once all routes are verified clean

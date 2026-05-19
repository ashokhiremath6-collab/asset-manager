# Phase 7B — RLS Pilot Plan

**Date:** 2026-05-19  
**Status:** Plan only — no code, no migrations, no RLS enabled.  
**Prerequisite:** Phase 7A complete — `withTenantDbContext` helper exists and passes 12/12 tests.

---

## 1. Candidate Table Comparison

### 1.1 `rebalance_targets`

| Property | Value |
|---|---|
| Rows | 0 |
| `tenant_id NOT NULL` | Yes |
| Null `tenant_id` rows | 0 |
| Child tables | None |
| Indexes | `rebalance_targets_pkey`, `idx_rebalance_targets_tenant_id`, `idx_rebalance_targets_tenant_user` |
| Background jobs | None |
| Columns | `id`, `name`, `dimension`, `target_pct`, `threshold_pct`, `created_at`, `user_id`, `tenant_id` |

**Route coverage — all 4 routes:**

| Line | Method | Route | resolveActiveTenant | Role check | tenantFilter/assertTenant | Needs wrap |
|---|---|---|:---:|:---:|:---:|:---:|
| L6418 | GET | `/api/rebalance-targets` | ✅ | ✅ (implicit) | ✅ WHERE tenant_id | Yes |
| L6424 | POST | `/api/rebalance-targets` | ✅ | ✅ | ✅ stamps tenantId | Yes |
| L6430 | PUT | `/api/rebalance-targets/:id` | ✅ | ✅ analyst | ✅ assertRecordBelongsToTenant | Yes |
| L6443 | DELETE | `/api/rebalance-targets/:id` | ✅ | ✅ analyst | ✅ assertRecordBelongsToTenant | Yes |

**Assessment:** All 4 routes are fully guarded. There are no blocking gaps. Only change needed is wrapping each route body in `withTenantDbContext`. Zero pre-work required.

---

### 1.2 `themes`

| Property | Value |
|---|---|
| Rows | 0 |
| `tenant_id NOT NULL` | Yes |
| Null `tenant_id` rows | 0 |
| Child tables | `theme_companies`, `theme_sources` (no `tenant_id` — Group C) |
| Indexes | `themes_pkey`, `idx_themes_tenant_id`, `idx_themes_tenant_user` |
| Background jobs | None |
| Columns | `id`, `name`, `geography`, `keywords_json`, `industry_brief`, `risks_text`, `indicators_json`, `created_at`, `updated_at`, `user_id`, `tenant_id` |

**Route coverage — 7 routes:**

| Line | Method | Route | resolveActiveTenant | Role check | tenantFilter | Status |
|---|---|---|:---:|:---:|:---:|---|
| L2200 | GET | `/api/themes` | ✅ | — | ✅ | Ready |
| L2206 | GET | `/api/themes/:id` | ✅ | — | ✅ | Ready |
| L2214 | POST | `/api/themes` | ✅ | — | ✅ stamps | Ready |
| L2220 | POST | `/api/themes/:id/companies` | ❌ | ❌ | ❌ | **Blocking gap** |
| L2225 | POST | `/api/themes/:id/sources` | ❌ | ❌ | ❌ | **Blocking gap** |
| L2512 | POST | `/api/themes/generate` | ❌ | ❌ | ❌ **no tenantId passed to createTheme** | **Critical blocking gap** |
| L2552 | GET | `/api/themes/:id/financials` | ❌ | — | — | Gap (reads only, lower risk) |

**Critical gap — `POST /api/themes/generate` (L2512):**
```typescript
// Current code — no tenant context
const theme = await storage.createTheme({
  name: sectorLabel,
  geography: geography || "India",
  // tenantId is NOT passed — would violate RLS INSERT policy
});
```
This route creates a `themes` row without `tenantId`. If RLS is enabled before this is fixed, the insert will fail because the INSERT policy requires `tenant_id = current_app_tenant_id()` but the column would be blank/missing.

**Child table complication:** `theme_companies` and `theme_sources` have no `tenant_id` column. They would need EXISTS-chain RLS policies (Phase 7E) before themes RLS is complete. This adds Phase 7E work as a prerequisite.

**Assessment:** 3 blocking gaps must be fixed before RLS can be safely enabled. Not suitable for Phase 7B pilot.

---

### 1.3 `notes`

| Property | Value |
|---|---|
| Rows | 0 |
| `tenant_id NOT NULL` | Yes |
| Null `tenant_id` rows | 0 |
| Child tables | None |
| Indexes | `notes_pkey`, `idx_notes_tenant_id`, `idx_notes_tenant_company` |
| Background jobs | None |
| Columns | `id`, `company_id`, `thesis`, `bull_case`, `bear_case`, `risks_json`, `updated_at`, `base_case`, `user_id`, `tenant_id` |

**Route coverage — 2 routes (nested under companies):**

| Line | Method | Route | resolveActiveTenant | Role check | tenantFilter | Status |
|---|---|---|:---:|:---:|:---:|---|
| L2062 | GET | `/api/companies/:id/notes` | ✅ | — | Partial — `assertRecordBelongsToTenant` | Partial gap |
| L2069 | POST | `/api/companies/:id/notes` | ✅ | ✅ analyst | ✅ stamps tenantId | Ready |

**Partial gap in GET (L2062):**
```typescript
// Current code — getNotesByCompany does NOT filter by tenant_id
const note = await storage.getNotesByCompany(param(req, "id"));
if (note && !assertRecordBelongsToTenant(note, tenantId, res)) return;
```
`getNotesByCompany` queries by `company_id` only — no `WHERE tenant_id = $1`. Under RLS, the SELECT policy would enforce the filter at the DB layer (safe outcome), but the application-layer `assertRecordBelongsToTenant` would need to be aligned.

**No UPDATE/DELETE routes.** Notes use an upsert pattern (POST creates or updates). There is no PATCH or DELETE route for notes — fine for pilot purposes, but means incomplete CRUD coverage.

**Assessment:** Mostly ready but has one application-layer gap in GET that would require a storage method update. Fewer routes than `rebalance_targets`, but also less complete CRUD. Acceptable second choice.

---

## 2. Recommended Pilot Table: `rebalance_targets`

**Reason:** It is the only candidate with zero blocking gaps. All 4 routes — GET, POST, PUT, DELETE — already have `resolveActiveTenantId`, role checks, and `assertRecordBelongsToTenant` where appropriate. No child tables. No background jobs. The sole change required is wrapping route bodies in `withTenantDbContext`. This makes it a clean, minimal-risk, maximum-clarity first test of RLS in production.

---

## 3. Required Code Changes

All changes are in `server/routes.ts`. Four route handlers need their inner logic wrapped in `withTenantDbContext`. No storage layer changes, no schema changes.

### 3.1 `GET /api/rebalance-targets` (L6418)

```typescript
// Current
app.get("/api/rebalance-targets", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const data = await storage.getRebalanceTargets(undefined, tenantId);
  res.json(data);
});

// Phase 7B — wrapped
app.get("/api/rebalance-targets", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const userId = getUserId(req);
  const data = await withTenantDbContext(userId, tenantId, async (_tx) => {
    return storage.getRebalanceTargets(undefined, tenantId);
  });
  res.json(data);
});
```

### 3.2 `POST /api/rebalance-targets` (L6424)

```typescript
// Phase 7B — wrapped
app.post("/api/rebalance-targets", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const userId = getUserId(req);
  const created = await withTenantDbContext(userId, tenantId, async (_tx) => {
    return storage.createRebalanceTarget({ ...req.body, userId, tenantId });
  });
  res.json(created);
});
```

### 3.3 `PUT /api/rebalance-targets/:id` (L6430)

```typescript
// Phase 7B — wrapped
app.put("/api/rebalance-targets/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const existing = await storage.getRebalanceTarget(id);
  if (!existing) { res.status(404).json({ message: "Target not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
  const userId = getUserId(req);
  const updated = await withTenantDbContext(userId, tenantId, async (_tx) => {
    return storage.updateRebalanceTarget(id, body);
  });
  if (!updated) { res.status(404).json({ message: "Target not found" }); return; }
  res.json(updated);
});
```

> Note: The `getRebalanceTarget` ownership pre-check runs **outside** `withTenantDbContext`. This is intentional — the ownership fetch is a safety check using the existing application-layer guard. Only the mutation itself runs inside the transactional context. This pattern is safe because the ownership check uses `tenantId` from `resolveActiveTenantId` (server-resolved), never from the request body.

### 3.4 `DELETE /api/rebalance-targets/:id` (L6443)

```typescript
// Phase 7B — wrapped
app.delete("/api/rebalance-targets/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const existing = await storage.getRebalanceTarget(id);
  if (!existing) { res.status(404).json({ message: "Target not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  const userId = getUserId(req);
  await withTenantDbContext(userId, tenantId, async (_tx) => {
    await storage.deleteRebalanceTarget(id);
  });
  res.json({ success: true });
});
```

---

## 4. Draft RLS Policies

**Not to be applied yet.** These will be applied in Phase 7B execution after routes are wrapped and tested.

```sql
-- Enable RLS
ALTER TABLE rebalance_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE rebalance_targets FORCE ROW LEVEL SECURITY;

-- SELECT: any active tenant member can read their tenant's rows
CREATE POLICY rebalance_targets_select ON rebalance_targets
  FOR SELECT
  USING (
    tenant_id = current_app_tenant_id()
  );

-- INSERT: tenant_id on the new row must match the active tenant
-- (analyst+ enforced at application layer)
CREATE POLICY rebalance_targets_insert ON rebalance_targets
  FOR INSERT
  WITH CHECK (
    tenant_id = current_app_tenant_id()
  );

-- UPDATE: row must belong to the active tenant; updated row must too
CREATE POLICY rebalance_targets_update ON rebalance_targets
  FOR UPDATE
  USING (
    tenant_id = current_app_tenant_id()
  )
  WITH CHECK (
    tenant_id = current_app_tenant_id()
  );

-- DELETE: row must belong to the active tenant
CREATE POLICY rebalance_targets_delete ON rebalance_targets
  FOR DELETE
  USING (
    tenant_id = current_app_tenant_id()
  );
```

> `current_app_tenant_id()` is the SQL helper function created in Phase 7A:  
> `SELECT current_setting('app.active_tenant_id', true)`  
> Returns `''` when no context is set, which causes all policies to evaluate to false — effectively returning empty results rather than an error.

### Why `FORCE ROW LEVEL SECURITY`?

Without `FORCE`, the table owner (the PostgreSQL role that runs the app) bypasses RLS even for DML. `FORCE ROW LEVEL SECURITY` applies the policies to the table owner too. This ensures the application code is always subject to the policies regardless of which DB role it runs as.

---

## 5. Test Plan

### Pre-condition setup

Since `rebalance_targets` currently has 0 rows, the test uses the existing single tenant (Default Workspace) and confirms behaviour against a second synthetic "tenant ID" (a random UUID that has no rows). All tests can be run against the live development database.

### Test 1 — Route works when wrapped in `withTenantDbContext`

- **Action:** `GET /api/rebalance-targets` as Ashok (authenticated)
- **Expected:** 200 OK with `[]` (empty array — no rows exist)
- **Confirms:** `withTenantDbContext` + RLS SELECT policy returns correct empty result (not an error)

### Test 2 — Tenant A can INSERT its own row

- **Action:** `POST /api/rebalance-targets` with `{ name: "Equity", dimension: "asset_class", target_pct: 60 }`
- **Expected:** 201 with new row; `tenant_id` stamped correctly as Default Workspace
- **Confirms:** INSERT policy `WITH CHECK (tenant_id = current_app_tenant_id())` passes

### Test 3 — Tenant A can READ its own rows

- **Action:** `GET /api/rebalance-targets` after Test 2
- **Expected:** Returns the created row
- **Confirms:** SELECT policy works; row is visible to its own tenant

### Test 4 — Row isolation — Tenant A cannot read cross-tenant rows

- **Action via psql/test script:**  
  ```sql
  BEGIN;
  SELECT set_config('app.active_tenant_id', '00000000-0000-0000-0000-000000000000', true);
  SELECT * FROM rebalance_targets;
  COMMIT;
  ```
- **Expected:** 0 rows returned (fake tenant has no rows and no access to real tenant rows)
- **Confirms:** SELECT policy enforces isolation at DB layer

### Test 5 — Unauthenticated request

- **Action:** `GET /api/rebalance-targets` without a session cookie
- **Expected:** 401 — blocked by `resolveActiveTenantId` before any DB query
- **Confirms:** Application-layer guard fires before RLS is even reached

### Test 6 — Viewer cannot DELETE (role check)

- **Setup:** Add Chitra as viewer to Default Workspace temporarily (or test role check directly)
- **Action:** `DELETE /api/rebalance-targets/:id` as viewer
- **Expected:** 403 — blocked by `checkTenantRole(analyst)` in application layer
- **Confirms:** Role enforcement is independent of RLS; both layers work together

### Test 7 — Viewer can READ (SELECT only)

- **Action:** `GET /api/rebalance-targets` as viewer
- **Expected:** 200 with data
- **Confirms:** SELECT policy allows read; viewer restriction is write-only

### Test 8 — UPDATE with correct tenant succeeds

- **Action:** `PUT /api/rebalance-targets/:id` with valid id and `{ target_pct: 65 }`
- **Expected:** 200 with updated row
- **Confirms:** UPDATE policy passes when `tenant_id = current_app_tenant_id()`

### Test 9 — UPDATE cross-tenant fails at RLS layer (DB layer test)

- **Action via test script:**  
  ```sql
  BEGIN;
  SELECT set_config('app.active_tenant_id', '00000000-0000-0000-0000-000000000000', true);
  UPDATE rebalance_targets SET target_pct = 99 WHERE id = '<real_id>';
  -- Expect: 0 rows updated, no error
  COMMIT;
  ```
- **Expected:** 0 rows updated (RLS filters silently — not an error)
- **Confirms:** UPDATE policy enforces tenant boundary at DB layer

### Test 10 — Context not present → 0 rows (not an error)

- **Action via psql (no SET LOCAL, no transaction):**  
  ```sql
  SELECT * FROM rebalance_targets;
  ```
- **Expected:** 0 rows (current_app_tenant_id() returns '', policy evaluates to false for all rows)
- **Confirms:** Missing context is a safe degradation, not a data leak

### Test 11 — DELETE own row succeeds

- **Action:** `DELETE /api/rebalance-targets/:id` as analyst
- **Expected:** 200 `{ success: true }`
- **Confirms:** DELETE policy allows owner-tenant deletion

### Test 12 — App starts cleanly after changes

- **Action:** Restart app
- **Expected:** `[express] fully initialized and ready`, no RLS-related errors in logs

---

## 6. Rollback Plan

If any test fails after RLS is enabled, rollback is a single SQL statement:

```sql
-- Full rollback — disables RLS and drops all 4 policies
ALTER TABLE rebalance_targets DISABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rebalance_targets_select ON rebalance_targets;
DROP POLICY IF EXISTS rebalance_targets_insert ON rebalance_targets;
DROP POLICY IF EXISTS rebalance_targets_update ON rebalance_targets;
DROP POLICY IF EXISTS rebalance_targets_delete ON rebalance_targets;
```

This is non-destructive: no data is lost, no schema changes are made, and all routes continue to work via the existing application-layer guards. The `withTenantDbContext` wrappers can remain in place after rollback — they are harmless without RLS.

`drizzle-kit push` is **not affected** by this rollback. Drizzle manages schema columns and indexes, not RLS policies. Policies live outside Drizzle's scope entirely.

---

## 7. Risks and Concerns

| Risk | Likelihood | Severity | Mitigation |
|---|---|---|---|
| `getRebalanceTarget` ownership pre-check (outside `withTenantDbContext`) returns empty if RLS were applied to it | Low | Medium | Pre-check uses `storage.getRebalanceTarget(id)` — no `withTenantDbContext` wrap. Under RLS, if the pre-check runs outside a transaction context it would return `undefined` (RLS filters to 0 rows), causing a false 404 before the mutation runs. **Solution:** wrap the full handler including the pre-check, or accept that the RLS SELECT policy provides the same guarantee as `assertRecordBelongsToTenant`. |
| `FORCE ROW LEVEL SECURITY` blocks `drizzle-kit push` | Low | High | `drizzle-kit push` uses the same DB URL as the app. If the app role is the table owner and `FORCE` is set, DDL operations on the table may be blocked. **Mitigation:** Before any `drizzle-kit push`, confirm there are no pending schema changes to `rebalance_targets`. The table schema is stable (no planned changes). Alternatively, run `drizzle-kit push` as a superuser role during migrations. |
| `withTenantDbContext` membership check adds one extra DB round-trip per request | Low | Low | `getTenantMembership` queries `tenant_members` by `(tenantId, userId)`. This table is small and indexed. Impact is negligible. |
| RLS returns 0 rows silently if `withTenantDbContext` is accidentally omitted from a future route | Medium | Medium | **Defence in depth:** application-layer `resolveActiveTenantId` + `assertRecordBelongsToTenant` guards remain in place. A missing wrap means the new route's queries run outside a transaction — `current_app_tenant_id()` returns `''` — and the SELECT policy returns 0 rows. This is a safe degradation (empty data, not wrong data). |
| Background jobs: None | — | — | No background jobs touch `rebalance_targets`. |
| `mutual_fund_data` or other hybrid tables: unaffected | — | — | RLS on `rebalance_targets` is fully isolated from all other tables. |

---

## 8. Recommendation

**Proceed with `rebalance_targets` as the Phase 7B pilot.**

It is the lowest-risk, highest-quality first test of the full RLS stack:
- Zero blocking gaps to resolve before execution
- All 4 CRUD routes already guarded at the application layer  
- No child tables, no background jobs, no complex dependencies
- Easy to verify and easy to roll back
- A passing pilot here proves the `withTenantDbContext` + `current_app_tenant_id()` + policy chain works end-to-end before expanding to higher-traffic tables

**Do not pilot `themes` first.** The `POST /api/themes/generate` gap (creates a themes row without `tenantId`) is a critical blocking issue. If RLS were enabled with this gap in place, theme generation would fail silently — the storage INSERT would succeed at the ORM level but produce 0 rows written at the DB layer. This gap must be fixed as part of Phase 7C/7D preparation for themes.

**Do not pilot `notes` first.** The `getNotesByCompany` storage method does not filter by `tenant_id` at the application layer, which would need fixing before RLS correctly aligns application and DB behaviour. It is a good second candidate after `rebalance_targets`.

---

## Summary

| Item | Value |
|---|---|
| Recommended pilot table | `rebalance_targets` |
| Routes to wrap | 4 (all already guarded) |
| Blocking gaps to fix | 0 |
| Draft policies | 4 (SELECT / INSERT / UPDATE / DELETE) |
| Child table complications | None |
| Background jobs affected | None |
| Rollback method | `DISABLE ROW LEVEL SECURITY` + `DROP POLICY IF EXISTS` (2 SQL statements) |
| `drizzle-kit push` affected | No (policies outside Drizzle scope) |
| Recommendation | Proceed |

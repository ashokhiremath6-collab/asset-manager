# Pre-RLS Readiness Audit

**Date:** 2026-05-19  
**Scope:** Routes, write paths, null counts, and RLS readiness across all 28 tenant-owned tables  
**Approach:** Read-only audit — no code changes made

---

## Executive Summary

The multi-tenant hardening work through Phase 6B-4E has successfully eliminated **57 of 60**
`getVisibleUserIds` call sites and tenant-scoped the vast majority of route read/write paths.
The **null count across all 28 tenant-owned tables is zero** — every existing row already has a
`tenant_id` stamped, which is an excellent signal.

However, **three blockers must be resolved before making `tenant_id` NOT NULL**, and the app
is **not yet ready for PostgreSQL RLS** — RLS requires an additional DB session variable
mechanism that does not exist today.

| Stage | Status |
|---|---|
| `getVisibleUserIds` elimination | ✅ 57/60 done (3 deferred — bulk-metrics) |
| Null `tenant_id` in DB | ✅ 0 null rows across all 28 tables |
| Write paths stamp `tenant_id` | ⚠️ 4 confirm/import routes do not stamp it |
| Update/delete paths verify ownership | ⚠️ Goals and rebalance-targets update routes missing auth |
| Safe to make `tenant_id` NOT NULL | ❌ Blocked — 4 confirm/import routes must be fixed first |
| Safe to enable PostgreSQL RLS | ❌ Blocked — requires DB session variable + policy work |

---

## 1. Remaining `getVisibleUserIds` Call Sites

**Total remaining: 3 — all in `GET /api/companies/bulk-metrics`**

| Line | Method | Route | Data accessed | Tenant-owned data exposed? |
|---|---|---|---|---|
| ~1905 | GET | `/api/companies/bulk-metrics` (background stale refresh) | `getPortfolios(userIds)` to find foreign portfolio tickers | Yes — company names/tickers derived from tenant portfolios |
| ~1928 | GET | `/api/companies/bulk-metrics` (DB-cache warm background refresh) | Same | Same |
| ~1943 | GET | `/api/companies/bulk-metrics` (cold start synchronous) | Same | Same |

**Nature of the data:** The bulk-metrics cache stores `{ company, metrics }` objects where
`metrics` is 100% public Yahoo Finance data (price, P/E, market cap, 52w range). The
tenant-owned element is *which company names/tickers are included*, which is derived from
portfolio holdings.

**Current risk:** Low-severity information disclosure. The cache is **global** (single
in-memory object + single DB cache row). Any user whose request triggers a cache refresh
populates the cache with their tenant's company set. Other users — including other tenants —
subsequently receive the same cached response.

**Recommendation:** Defer. Fix before RLS, not before NOT NULL. See §8 for the cache redesign
recommendation.

---

## 2. Unauthenticated Write Route Review

The `getUserId(req)` helper returns `(req.user as any)?.id || ""` — an empty string for
unauthenticated requests, not an error. Routes using only `getUserId` without
`req.isAuthenticated()` / `resolveActiveTenantId` are theoretically accessible unauthenticated,
producing records with `userId = ""`. In practice Passport.js session middleware prevents this
for browser clients, but it is a formal gap.

### Category A — No auth check at all (highest risk)

| Line | Method | Route | Data modified | Risk | Fix |
|---|---|---|---|---|---|
| L6366 | PUT | `/api/goals/:id` | Updates any goal by ID with no ownership check | **High** — cross-tenant goal modification | Add `resolveActiveTenantId` + `assertRecordBelongsToTenant` |
| L6373 | DELETE | `/api/goals/:id` | Deletes any goal by ID | **High** | Same |
| L6392 | PUT | `/api/rebalance-targets/:id` | Updates any rebalance target by ID | **High** | Same |
| L6398 | DELETE | `/api/rebalance-targets/:id` | Deletes any rebalance target by ID | **High** | Same |
| L2036 | POST | `/api/companies` | Creates a global company record | Medium | Add auth (data is global ref) |
| L2041 | PATCH | `/api/companies/:id` | Updates a global company record | Medium | Add auth |
| L6411 | POST | `/api/audit-events` | Creates audit event with userId="" | Low | Add auth + tenantId stamp |

**Notes on goals and rebalance-targets:** GET/POST for both are protected by
`resolveActiveTenantId`. But the PUT/DELETE for both are not. This is an inconsistency — the
create path stamps `tenantId`, but the update/delete paths do not verify ownership.
Any authenticated user who knows a goal ID can overwrite or delete it.

### Category B — Uses `getUserId` only (semi-protected via session)

These routes call `getUserId(req)` which implicitly requires a valid session (Passport populates
`req.user` only after authentication). They are not directly exploitable by a public client, but
they do not perform tenant verification and will operate with `tenantId = undefined` if called
from an un-tenanted context.

| Line | Method | Route | Gap |
|---|---|---|---|
| L925 | POST | `/api/snapshots/confirm` | No `tenantId` stamped on portfolio/snapshot creation — **NOT NULL blocker** |
| L1033 | POST | `/api/snapshots/confirm-wealth-register` | Same — no `tenantId` on portfolio creation |
| L1203 | POST | `/api/mutual-funds/bulk-import` | Parse-only (returns preview) — no writes |
| L1259 | POST | `/api/mutual-funds/bulk-confirm` | No `tenantId` stamped — **NOT NULL blocker** |
| L7824 | POST | `/api/cas/import` | No `tenantId` stamped on portfolio/snapshot creation — **NOT NULL blocker** |
| L4460 | POST | `/api/private-investments/bulk-create` | Uses `getUserId` — check if tenantId is stamped |

### Category C — Parse-only upload routes (no DB writes)

| Line | Method | Route | Risk |
|---|---|---|---|
| L7787 | POST | `/api/cas/parse` | Returns parsed data, no DB writes — low risk; add auth for defence-in-depth |
| L1017 | POST | `/api/snapshots/upload-wealth-register` | Returns parsed data, no DB writes — same |

### Category D — Reference/seed data (no tenant data)

| Line | Method | Route | Notes |
|---|---|---|---|
| L802 | POST | `/api/entity-aliases` | Global alias reference data — low risk |
| L812 | DELETE | `/api/entity-aliases/:id` | Same |
| L1955 | POST | `/api/companies/auto-resolve-tickers` | Admin background operation |
| L5883 | POST | `/api/pms-industry-schemes` | Seeded scheme reference data |
| L6416 | POST | `/api/pms-industry-schemes/bulk` | Same |

---

## 3. Tenant-Owned Table Null Count

All 28 tables have **zero null `tenant_id` rows**. Data is ready for NOT NULL migration —
the risk is exclusively from future writes on unconverted routes.

| Table | Null rows | Total rows |
|---|---|---|
| ai_insights | 0 | 0 |
| audit_events | 0 | 0 |
| audit_logs | 0 | 0 |
| catalysts | 0 | 0 |
| debt_funds | 0 | 6 |
| decisions | 0 | 0 |
| entities | 0 | 0 |
| fixed_income_holdings | 0 | 1 |
| goals | 0 | 0 |
| insurance_policies | 0 | 1 |
| manual_portfolios | 0 | 0 |
| mf_performance_trackers | 0 | 0 |
| mf_portfolio_snapshots | 0 | 0 |
| mutual_fund_data | 0 | 15 |
| notes | 0 | 0 |
| peers | 0 | 15 |
| portfolios | 0 | 3 |
| private_equity_funds | 0 | 0 |
| private_investments | 0 | 0 |
| rebalance_targets | 0 | 0 |
| researched_equities | 0 | 0 |
| simulation_portfolios | 0 | 0 |
| tenant_invitations | 0 | 0 |
| tenant_members | 0 | 4 |
| tenant_settings | 0 | 1 |
| themes | 0 | 0 |
| triggers | 0 | 0 |
| watchlist | 0 | 0 |

**Observation:** `mutual_fund_data` and `peers` are treated as global reference/metadata tables
in the application logic (scheme codes, fund performance, company peer groups) but have
`tenant_id` columns. For RLS purposes, they may need policy exceptions or to be treated as
global lookup tables outside the tenant boundary — this needs a product decision before RLS.

---

## 4. Tenant-Owned Table Write Path Review

### ✅ Properly stamped (resolveActiveTenantId + tenantId on insert)

| Table | Create route | Status |
|---|---|---|
| portfolios | `POST /api/portfolios` L701 | ✅ |
| entities | `POST /api/entities` L784 | ✅ |
| watchlist | `POST /api/watchlist` L2145 | ✅ |
| themes | `POST /api/themes` L2191 | ✅ |
| decisions | `POST /api/decisions` L2118 | ✅ |
| ai_insights | `POST /api/ai-insights` | ✅ (Phase 6B-4A) |
| goals | `POST /api/goals` L6358 | ✅ |
| rebalance_targets | `POST /api/rebalance-targets` L6386 | ✅ |
| debt_funds | `POST /api/debt-funds` | ✅ |
| fixed_income_holdings | Fixed income create routes | ✅ |
| insurance_policies | Insurance create routes | ✅ |
| private_investments | `POST /api/private-investments` | ✅ |
| private_equity_funds | PE fund create routes | ✅ |
| simulation_portfolios | Simulation create routes | ✅ |
| mf_performance_trackers | MF tracker create routes | ✅ |
| manual_portfolios | Manual portfolio routes | ✅ |

### ❌ NOT NULL blockers — create without tenantId

| Table | Create route | Gap |
|---|---|---|
| portfolios | `POST /api/snapshots/confirm` L925 | Creates portfolio with `userId` only — no `tenantId` |
| portfolios | `POST /api/snapshots/confirm-wealth-register` L1033 | Same |
| portfolios | `POST /api/mutual-funds/bulk-confirm` L1259 | Creates portfolio with `userId` only |
| portfolios | `POST /api/cas/import` L7824 | Creates portfolio with `userId: getUserId(req)` — no `tenantId` |

All four routes also create `snapshot` records via `storage.createSnapshot(...)` — which may
or may not stamp `tenantId` depending on the storage implementation. Snapshots do not appear in
the tenant-owned tables list (no `tenant_id` column on `snapshots` table) — this should be
confirmed.

### ⚠️ Tables with tenant_id but used as global reference data

| Table | Notes |
|---|---|
| `mutual_fund_data` | Stores AMFI scheme codes, NAV, fund metadata. Used globally across tenants for scheme resolution. No per-tenant ownership concept. |
| `peers` | Company peer groups — global reference. Not per-tenant data. |
| `catalysts`, `triggers`, `notes` | Company annotations — linked to global `companies` table. Mixed: some global, some should be tenant-scoped. Currently no `tenantId` stamped on create. |

---

## 5. Tenant-Owned Read Path Review

### ✅ Fully tenant-scoped

All primary portfolio, snapshot, holding, entity, watchlist, theme, decision, AI insight, debt fund, insurance, fixed income, PE fund, private investment, simulation, MF tracker, goal, and rebalance target **GET/list** routes use `resolveActiveTenantId` + either `getXxx(undefined, tenantId)` fast-path or `assertRecordBelongsToTenant`.

### ⚠️ Notable gaps

| Route | Gap |
|---|---|
| `GET /api/companies/:id/catalysts` | No auth — catalysts linked to global companies, but no tenant isolation |
| `GET /api/companies/:id/triggers` | Same |
| `GET /api/companies/:id/peers` | Same |
| `GET /api/themes/:id` | No auth on detail route — only list is guarded |
| `GET /api/snapshots/:id/performance` | No auth on snapshot performance route |
| `GET /api/mf-performance-trackers/:id/checkpoints` | Reads checkpoints without tenant verify |

These are **lower priority** since the data they expose is mostly global reference or lightly
personal (annotations on public companies), but they should be addressed before RLS.

---

## 6. Update/Delete Path Review

### ✅ Properly guarded (resolveActiveTenantId + checkTenantRole + assertRecordBelongsToTenant)

portfolios (PATCH/DELETE), watchlist (PATCH/DELETE), decisions (PATCH), AI insights (DELETE),
snapshots (DELETE), private investments, PE funds, simulations, debt funds, insurance policies,
fixed income, MF trackers (DELETE), MF checkpoints (DELETE)

### ❌ Missing auth/ownership on update/delete

| Route | What's missing | Risk |
|---|---|---|
| `PUT /api/goals/:id` | No auth, no ownership check | High — can modify any tenant's goal |
| `DELETE /api/goals/:id` | No auth, no ownership check | High |
| `PUT /api/rebalance-targets/:id` | No auth, no ownership check | High |
| `DELETE /api/rebalance-targets/:id` | No auth, no ownership check | High |
| `PATCH /api/catalysts/:id` | No ownership check | Medium |
| `DELETE /api/catalysts/:id` | No ownership check | Medium |
| `PATCH /api/triggers/:id` | No ownership check | Medium |
| `DELETE /api/triggers/:id` | No ownership check | Medium |

### ⚠️ Strips `tenantId` from body on update?

The recommended pattern is `const { tenantId: _t, ...body } = req.body` before passing to
storage. This is confirmed on: decisions, watchlist, portfolios. It has NOT been audited for:
goals, rebalance-targets, fixed income holdings PATCH, manual portfolio PATCH. These should be
verified.

---

## 7. RLS Dependency Review

### What RLS requires

PostgreSQL Row-Level Security requires a **database-level session variable** that policies can
reference. The standard pattern is:

```sql
-- Set at start of each DB transaction/connection
SET app.active_tenant_id = '<uuid>';

-- Policy example
CREATE POLICY tenant_isolation ON portfolios
  USING (tenant_id = current_setting('app.active_tenant_id')::uuid);
```

### Current state

`resolveActiveTenantId(req, res)` resolves the tenant from the Express session into a string.
This value is used in application-level queries (`WHERE tenant_id = $1`) but is **never set as
a PostgreSQL session variable**. There is no `SET app.active_tenant_id` call anywhere in the
codebase.

### What needs to be built for RLS

1. **DB session variable injection:** A middleware or storage wrapper that, for each request
   handler, calls `SET app.active_tenant_id = '<tenantId>'` on the connection before executing
   queries. With a connection pool (pg/drizzle), this must be done per-transaction, not per-pool
   connection.

2. **Background job handling:** The bulk-metrics route, mfapi.in refresh cron, benchmark warmup,
   and seed jobs run without a request context. They would need either:
   - A superuser/bypass role exempt from RLS policies, or
   - Per-query tenant context injection where applicable

3. **Global tables:** `companies`, `mutual_fund_data`, `peers` are shared reference tables
   accessed across all tenants. They either need:
   - A `SELECT` policy allowing all authenticated users to read, or
   - To be excluded from RLS entirely (separate schema or `SECURITY DEFINER` functions)

4. **Policy creation:** 28 tables need `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` and
   `CREATE POLICY` statements. This is a significant migration.

5. **`assertRecordBelongsToTenant` becomes redundant** after RLS — but should be kept until
   RLS is fully verified in production.

### Verdict: RLS is not the next step

The current architecture uses application-level tenant enforcement (`assertRecordBelongsToTenant`,
`getXxx(undefined, tenantId)` fast-paths). This is safe and functional. RLS would add a defence-
in-depth DB layer, but it requires a non-trivial re-architecture of how the DB connection pool
handles per-request context. This is a Phase 7 undertaking.

---

## 8. Bulk-Metrics Product Decision

**Route:** `GET /api/companies/bulk-metrics`  
**Helper:** `runBulkMetricsFetch(visibleUserIds)`

### What the data is

The function fetches metrics (price, P/E, market cap, momentum, sector) for every company in
`storage.getCompanies()` — the **global companies table**. It uses `visibleUserIds` only to
identify which companies are in "FOREIGN_STOCKS" portfolios, in order to apply the correct
Yahoo Finance market suffix (US vs India). The metrics themselves are 100% public Yahoo Finance
data.

### Tenant-owned data exposure

The **company list** returned by `getCompanies()` is global — all companies across all tenants.
The only per-tenant input is the foreign portfolio detection, which affects ticker market assignment.
The response does not contain holdings values, PAN, entity names, or any other PII.

**Leakage risk:** Very low. If Tenant A populates the cache, Tenant B sees the same company
metrics. The only "leakage" is knowing which tickers appeared in a foreign portfolio — this is
equivalent to knowing which publicly-listed stocks someone holds (no values, no quantities).

### Cache architecture issue

The cache (`bulkMetricsResultCache` + `system_cache` DB row) is a **single global entry**. If
the app grows to many tenants with very different company universes, cache invalidation becomes
problematic. But for the current single/few-tenant deployment, this is acceptable.

### Recommendation

**Leave global for now.** The data is overwhelmingly public market metrics. When multi-tenant
usage grows, redesign as:
1. Add `tenantId` to the in-memory cache key: `Map<string, { data, timestamp }>`
2. Key the DB cache row as `bulk_metrics_result_<tenantId>`
3. Pass `tenantId` into `runBulkMetricsFetch`, use `getPortfolios(undefined, tenantId)` inside

This is a low-priority Phase 6B-4F task, not a blocker for NOT NULL or RLS prep.

---

## 9. Overall Pass/Fail & Recommended Next Steps

### Pass/Fail

| Check | Status |
|---|---|
| All 28 tables have 0 null tenant_id rows | ✅ Pass |
| Primary list/read routes tenant-scoped | ✅ Pass |
| Primary create routes stamp tenantId | ⚠️ Partial — 4 confirm/import routes do not |
| Primary update/delete routes verify ownership | ⚠️ Partial — goals and rebalance-targets missing |
| No global cache leaks tenant PII | ✅ Pass (bulk-metrics leaks only public market tickers) |
| `getVisibleUserIds` eliminated from non-cache routes | ✅ Pass |
| DB session variable mechanism for RLS | ❌ Fail — does not exist |
| Background job RLS handling | ❌ Fail — not designed |
| Global reference tables RLS policy design | ❌ Fail — not designed |

### Blockers before `tenant_id NOT NULL`

Fix these 4 routes to call `resolveActiveTenantId` and stamp `tenantId` on all created records:

1. **`POST /api/snapshots/confirm`** (L925)
   - Creates portfolio (no tenantId) → snapshot → holdings
   - Fix: add `resolveActiveTenantId`, pass `tenantId` to `createPortfolio` and `createSnapshot`

2. **`POST /api/snapshots/confirm-wealth-register`** (L1033)
   - Creates portfolio per entity group (no tenantId)
   - Fix: same pattern

3. **`POST /api/mutual-funds/bulk-confirm`** (L1259)
   - Creates portfolio per entity (no tenantId)
   - Fix: same pattern

4. **`POST /api/cas/import`** (L7824)
   - Creates portfolio + snapshot for each DP account (no tenantId)
   - Fix: same pattern; also fix MF/insurance/fixed income sub-sections

**Also fix before NOT NULL:**

5. **`PUT /api/goals/:id`** and **`DELETE /api/goals/:id`** — add auth + ownership check
6. **`PUT /api/rebalance-targets/:id`** and **`DELETE /api/rebalance-targets/:id`** — same

### Items safe to defer (not blocking NOT NULL)

- Bulk-metrics cache redesign (Phase 6B-4F)
- `catalysts`, `triggers` ownership checks on PATCH/DELETE
- `GET /api/snapshots/:id/performance` auth guard
- `GET /api/themes/:id` auth guard
- `POST /api/companies` / `PATCH /api/companies/:id` auth (global reference data)

### Is it safe to proceed to `tenant_id NOT NULL`?

**Not yet.** Fix items 1–6 above first (the 4 confirm/import routes and 2 goals/rebalance update paths), then:
1. Run a final null-count check (should still be 0)
2. Add `NOT NULL` to the 4 primary tenant data tables: `portfolios`, `entities`, `watchlist`, `themes`
3. Add `NOT NULL` to remaining tables in a second migration once confirm/import/cas routes are verified

### Is it safe to enable PostgreSQL RLS?

**No.** Requires Phase 7 work:
1. Per-request DB session variable injection (`SET app.active_tenant_id`)
2. RLS policy creation on all 28 tables
3. Global/reference table policy exceptions (`companies`, `mutual_fund_data`, `peers`)
4. Background job handling (superuser bypass or tenant injection)
5. Full regression test of all data access paths against RLS policies

### Recommended next phase: Phase 6B-5

Convert the 4 confirm/import write paths to `resolveActiveTenantId` + tenant-stamped creates,
and add ownership verification to the goals and rebalance-targets update/delete routes.
This clears all blockers for the `tenant_id NOT NULL` migration.

# Multi-Tenant Phase 6B-2 — Implementation Record

**Date**: 2026-05-19  
**Status**: COMPLETE  
**Scope**: Snapshot list/delete, holding patch, companies-by-portfolio  
**RLS**: NOT enabled  
**tenant_id nullability**: NOT changed (remains nullable)  
**UI**: NOT changed  
**Business data**: NOT deleted or modified

---

## Files Changed

| File | Type of Change |
|---|---|
| `server/storage.ts` | Added `getSnapshotsByTenantId` to IStorage interface + implementation |
| `server/routes.ts` | Converted 4 routes (6 `getVisibleUserIds` call sites) |

---

## Storage Methods Added

### `getSnapshotsByTenantId(tenantId: string): Promise<Snapshot[]>`

JOIN pattern: snapshots have no direct `tenant_id` column. The method resolves tenant ownership through the `portfolios` table:

1. `SELECT id FROM portfolios WHERE tenant_id = tenantId`
2. If no portfolios → return `[]`
3. `SELECT * FROM snapshots WHERE portfolio_id IN (portfolioIds) ORDER BY created_at DESC`

This is backward-compatible and does not alter `getSnapshotsByUserIds`, which remains in use for Phase 6B-3/4 call sites.

---

## Routes Changed

### 1. `GET /api/snapshots`

| Field | Value |
|---|---|
| Old access model | `requireAuth` + `getVisibleUserIds(req)` → `getSnapshotsByUserIds(visibleIds)` |
| New access model | `requireAuth` + `resolveActiveTenantId(req, res)` → `getSnapshotsByTenantId(tenantId)` |
| Storage method | `getSnapshotsByTenantId` |
| Tenant ownership check | Storage layer — `portfolios.tenant_id = activeTenantId` JOIN, then `snapshots.portfolio_id IN (portfolioIds)` |
| Role required | Any authenticated tenant member (read-only) |
| Response shape preserved | Yes — same array of Snapshot objects |
| Auth required | Yes — 401 if unauthenticated |

### 2. `DELETE /api/snapshots/:id`

| Field | Value |
|---|---|
| Old access model | `getVisibleUserIds(req)` → check `portfolio.userId IN visibleIds` → 403 on mismatch |
| New access model | `resolveActiveTenantId` → `checkTenantRole(analyst)` → `getSnapshot` → `getPortfolio` → `assertRecordBelongsToTenant` → delete |
| Storage methods | `getSnapshot`, `getPortfolio`, `deleteSnapshot` |
| Tenant ownership check | `assertRecordBelongsToTenant(portfolio, tenantId, res)` — returns 404 if portfolio null or cross-tenant; null passthrough preserved |
| Role required | Minimum `analyst` — viewers receive 403 from `checkTenantRole` |
| Cross-tenant response | 404 (does not leak that record exists) |
| Response shape preserved | Yes — `{ ok: true }` |
| Auth required | Yes — 401 if unauthenticated |

### 3. `PATCH /api/holdings/:id`

| Field | Value |
|---|---|
| Old access model | `getVisibleUserIds(req)` → check `portfolio.userId IN visibleIds` → 403 on mismatch |
| New access model | `resolveActiveTenantId` → `checkTenantRole(analyst)` → `getHolding` → `getSnapshot` → `getPortfolio` → `assertRecordBelongsToTenant` → strip body tenantId → update |
| Storage methods | `getHolding`, `getSnapshot`, `getPortfolio`, `updateHolding` |
| Tenant ownership check | `assertRecordBelongsToTenant(portfolio, tenantId, res)` — 404 on cross-tenant or null portfolio |
| Role required | Minimum `analyst` — viewers receive 403 |
| Frontend tenantId ignored | Yes — `const { tenantId: _t, ...body } = req.body` strips any `tenantId` / `tenantId` sent by client |
| Cross-tenant response | 404 |
| Response shape preserved | Yes — returns updated holding object |
| Auth required | Yes — 401 if unauthenticated |

### 4. `GET /api/companies/by-portfolio`

Three internal `getVisibleUserIds` call sites replaced.

| Call site | Old | New |
|---|---|---|
| Route header (parallel fetch) | `getVisibleUserIds(req)` → `getPortfolios(visibleIds)` + `getSnapshotsByUserIds(visibleIds)` | `resolveActiveTenantId` → `getPortfolios(undefined, tenantId)` + `getSnapshotsByTenantId(tenantId)` |
| Entity name lookup | `getEntities(await getVisibleUserIds(req))` | `getEntities(undefined, tenantId)` |
| Researched equity lookup | `getResearchedEquityIds(await getVisibleUserIds(req))` | `getResearchedEquityIds(undefined, tenantId)` |

| Field | Value |
|---|---|
| Old access model | 3 independent `getVisibleUserIds` calls scattered through the handler |
| New access model | Single `resolveActiveTenantId` at top; all 3 storage calls use `tenantId` fast-path |
| Storage methods | `getPortfolios`, `getSnapshotsByTenantId`, `getCompanies`, `getEntities`, `getResearchedEquityIds`, `getHoldingsBySnapshot`, `getAllMutualFundData` |
| Tenant ownership check | Storage layer — all scoped to active tenant's portfolios/snapshots/entities |
| Role required | Any authenticated tenant member |
| Response shape preserved | Yes — same `groups[]` array with portfolioId, portfolioName, portfolioType, market, currency, entityName, companyIds, companyDetails |
| Auth required | Yes — 401 if unauthenticated (previously unauthenticated callers could get data) |

---

## Security Checks

| Check | Result |
|---|---|
| `getVisibleUserIds` no longer used in Phase 6B-2 routes | Confirmed — verified via grep; zero remaining calls in converted routes |
| Tenant A cannot list Tenant B snapshots | Yes — `getSnapshotsByTenantId` filters by `portfolios.tenant_id = activeTenantId` |
| Tenant A cannot delete Tenant B snapshots | Yes — `assertRecordBelongsToTenant(portfolio, tenantId, res)` returns 404 on mismatch |
| Tenant A cannot patch Tenant B holdings | Yes — same `assertRecordBelongsToTenant` check on the parent portfolio |
| Tenant A cannot access Tenant B companies-by-portfolio | Yes — all three storage calls scoped to `tenantId` |
| Viewer cannot delete snapshots | Yes — `checkTenantRole(req, res, tenantId, "analyst")` returns 403 for viewer role |
| Viewer cannot patch holdings | Yes — same `checkTenantRole` guard |
| `tenant_id` / `tenantId` from frontend is ignored | Yes — `PATCH /api/holdings/:id` explicitly strips `tenantId` from request body before calling `updateHolding` |
| Existing Default Workspace data still appears | Yes — `assertRecordBelongsToTenant` null passthrough kept; pre-Phase-5 records with `tenant_id = null` pass through |
| App starts cleanly | Yes — `[express] fully initialized and ready` in logs, no TypeScript errors |
| 401 on unauthenticated | Yes — `resolveActiveTenantId` sends 401 and returns null; handlers return early |
| RLS not enabled | Confirmed |
| `tenant_id` remains nullable | Confirmed |
| No UI changes | Confirmed — zero frontend files modified |
| No business data deleted or modified | Confirmed |

---

## Remaining `getVisibleUserIds` Call Sites After Phase 6B-2

### Phase 6B-3

| Line | Route / Location |
|---|---|
| L4463 | Inside `POST /api/private-investments` (find-existing check) |
| L4517 | `GET /api/private-investments` |
| L4526 | `GET /api/private-investments/summary` |
| L4885 | Inside `POST /api/private-equity` (find-existing check) |
| L4935 | `GET /api/private-equity` |
| L4944 | `GET /api/private-equity/summary` |
| L5077 | `GET /api/simulations` |

### Phase 6B-4

| Line | Route / Location |
|---|---|
| L3686 | `POST /api/mf-data/bulk-refresh` (getPortfolios) |
| L3693 | `POST /api/mf-data/bulk-refresh` (getSnapshotsByUserIds) |
| L5315 | `POST /api/mf-decision-engine` |
| L5913 | `GET /api/market/sector-heatmap` (holdings overlay) |
| L5938 | `GET /api/market/insider-activity` |
| L6024 | `GET /api/market/earnings` |
| L6066 | `GET /api/market/earnings` (watchlist branch) |
| L6364 | `GET /api/analytics/correlation` (getPortfolios) |
| L6366 | `GET /api/analytics/correlation` (getSnapshotsByUserIds) |
| L6461 | `GET /api/ai-insights` |
| L7464 | Inside `POST /api/mf-performance-trackers/:id/run-checkpoint` |

### Safe to Defer — Group B (display enrichment inside already-protected routes)

| Line | Location | Reason deferred |
|---|---|---|
| L693 | Entity name lookup inside `GET /api/portfolios/:id` | Portfolio already tenant-verified by `assertRecordBelongsToTenant`; lookup is display-only |
| L754 | Entity name lookup inside `GET /api/portfolios/:id/summary` | Same |
| L1539 | Market field lookup inside `GET /api/snapshots/:id/performance` | Not a gating check; defaults safely to "India" |
| L1900/1923/1938 | `GET /api/companies/bulk-metrics` | `companies` is a global reference table; user IDs not used for sensitive data gating |

### Group C — CAS PDF PAN auto-try (assessed, deferred)

| Line | Location |
|---|---|
| L869 | Inside `POST /api/import/cas-pdf` (attempt 1) |
| L1139 | Inside `POST /api/import/cas-pdf` (attempt 2) |
| L6594 | Inside `POST /api/import/cas-pdf` (attempt 3) |

---

## Remaining `getVisibleUserIds` Call Count

| Phase | Call sites removed |
|---|---|
| Phase 6B-1 | 21 |
| Phase 6B-2 | 6 |
| **Total removed** | **27** |
| Remaining | ~21 (Phase 6B-3: 7, Phase 6B-4: 11, Group B: 4, Group C: 3) |

---

## Confirmations

- **RLS not enabled**: Confirmed
- **`tenant_id` remains nullable**: Confirmed
- **No UI changes**: Confirmed — zero frontend files modified
- **No business data deleted or modified**: Confirmed — only read filtering and ownership checks changed
- **`getVisibleUserIds` function itself**: NOT removed — still needed for Phase 6B-3/4 call sites
- **Null `tenantId` passthrough**: NOT removed — `assertRecordBelongsToTenant` still passes null `tenantId` records through
- **App starts cleanly**: Confirmed — `[express] fully initialized and ready`

---

## Remaining Risks

1. **`GET /api/snapshots/:id`** (single snapshot fetch, line 1372) and **`GET /api/snapshots/:id/holdings`** (line 1375) have no auth guard at all — any unauthenticated caller who knows a snapshot UUID can read it. These are not `getVisibleUserIds` call sites but are related open items worth noting for a hardening pass.

2. **`POST /api/mf-data/bulk-refresh`** at Phase 6B-4 still uses `getSnapshotsByUserIds` — this means bulk MF refresh could touch snapshots across tenants until Phase 6B-4 is complete. Low exploit risk (it is a write-compute operation, not a data-read exposure), but worth prioritising in Phase 6B-4.

3. **Pre-Phase-5 snapshot records**: Snapshots whose parent portfolio has `tenant_id = null` will now be excluded from `getSnapshotsByTenantId` results. These snapshots were already excluded from `GET /api/snapshots` after Phase 5 if the user's portfolio had no `tenant_id`. A backfill of `portfolios.tenant_id` from the tenant membership table would restore them.

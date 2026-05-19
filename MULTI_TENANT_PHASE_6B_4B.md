# Multi-Tenant Phase 6B-4B — Market Analytics

**Date**: 2026-05-19  
**Status**: COMPLETE  
**Scope**: Market analytics and correlation routes — sector-heatmap, insider-activity, earnings, correlation  
**RLS**: NOT enabled  
**tenant_id nullability**: NOT changed (remains nullable)  
**UI**: NOT changed  
**Business data**: NOT deleted or modified

---

## Files Changed

| File | Type of Change |
|---|---|
| `server/routes.ts` | Converted 4 routes — 6 `getVisibleUserIds` call sites eliminated; `_req`/`req` bug fixed |

No storage method changes — all required methods already had `tenantId` fast-paths from prior phases.

---

## Storage Methods Used (No Changes Needed)

| Method | Fast-path available since |
|---|---|
| `getPortfolios(undefined, tenantId)` | Phase 6B-1 |
| `getSnapshotsByTenantId(tenantId)` | Phase 6B-2 |
| `getWatchlist(undefined, tenantId)` | Phase 6B-1 |

---

## Routes Changed

### `GET /api/market/sector-heatmap`

| Field | Value |
|---|---|
| Old access model | No auth guard; handler signature `async (_req, res)` with `req` referenced in body — ReferenceError silently swallowed by `catch {}`, causing `holdingsBySector` to always be `{}` (holdings overlay never worked); `getSnapshotsByUserIds(getVisibleUserIds(req))` across all user groups |
| New access model | `resolveActiveTenantId` guard (401 if unauthenticated); tenant-scoped `getSnapshotsByTenantId(tenantId)` |
| Storage method (tenant-scoped) | `getSnapshotsByTenantId(tenantId)` — for holdings overlay only |
| Global data left global | Yes — sector ETF price fetches (Yahoo Finance for BANKBEES.NS, ITBEES.NS, etc.) are unchanged; no user data involved |
| Tenant-scoped data | Holdings overlay: `holdingsBySector` now built from active tenant's snapshots only |
| Pre-existing bug fixed | Yes — handler signature changed from `async (_req, res)` to `async (req, res)`; `req` now properly bound; portfolio overlay now works for the first time |
| Response shape preserved | Yes — `{ sectors: [...], holdingsBySector: {...} }` unchanged |

---

### `GET /api/market/insider-activity`

| Field | Value |
|---|---|
| Old access model | No auth guard; `getPortfolios(getVisibleUserIds(req))` — loaded portfolios of all user groups to derive ticker list |
| New access model | `resolveActiveTenantId` guard (401 if unauthenticated); `getPortfolios(undefined, tenantId)` — only active tenant's portfolios used to derive ticker relevance |
| Storage method (tenant-scoped) | `getPortfolios(undefined, tenantId)` |
| Global data left global | Yes — `getCompanies()` is global reference data; `getStockMetrics` / Yahoo Finance calls are public market data; not changed |
| Tenant-scoped data | Which portfolio tickers are checked for insider ownership data (up to 20 tickers); reveals which stocks the tenant holds |
| Response shape preserved | Yes — array of `{ ticker, name, promoterPct, institutionalPct, floatPct, insiderCount, institutionCount, currentPrice, dayChange }` unchanged |

---

### `GET /api/market/earnings`

| Field | Value |
|---|---|
| Old access model | No auth guard; `getVisibleUserIds(req)` → `getPortfolios(userIds)` + `getWatchlist(getVisibleUserIds(req))` — portfolio and watchlist stocks of all user groups |
| New access model | `resolveActiveTenantId` guard (401 if unauthenticated); `getPortfolios(undefined, tenantId)` + `getWatchlist(undefined, tenantId)` |
| Storage methods (tenant-scoped) | `getPortfolios(undefined, tenantId)` + `getWatchlist(undefined, tenantId)` |
| Global data left global | Yes — `getCompanies()` is global reference data; NSE board meetings fetch, Yahoo Finance earnings data are all public; not changed |
| Tenant-scoped data | Which portfolio stocks and watchlist items are used to filter earnings relevance; reveals holdings and watchlist composition |
| Response shape preserved | Yes — `{ portfolioStocks, watchlistStocks, nseBoardMeetings, yahooEarnings, ... }` structure unchanged |
| Call sites converted | L6091 (`const userIds = ...` line removed) + L6092 (`getPortfolios(userIds)` → `getPortfolios(undefined, tenantId)`) + L6133 (`getWatchlist(...)` → `getWatchlist(undefined, tenantId)`) |

---

### `GET /api/analytics/correlation`

| Field | Value |
|---|---|
| Old access model | No auth guard; handler typed as `async (req, res)` (no explicit types); `getPortfolios(getVisibleUserIds(req))` + `getSnapshotsByUserIds(getVisibleUserIds(req))` — full portfolio + snapshot data of all user groups |
| New access model | `resolveActiveTenantId` guard (401 if unauthenticated); handler typed as `async (req: Request, res: Response)`; `getPortfolios(undefined, tenantId)` + `getSnapshotsByTenantId(tenantId)` |
| Storage methods (tenant-scoped) | `getPortfolios(undefined, tenantId)` + `getSnapshotsByTenantId(tenantId)` |
| Global data left global | Yes — Yahoo Finance chart fetches for price history are public market data; not changed |
| Tenant-scoped data | The equity holdings used to build the Pearson correlation matrix: portfolio selection, snapshot selection, holdings, tickers, and values — all restricted to active tenant |
| Response shape preserved | Yes — `{ stocks: [{ticker, name, value}], matrix: number[][] }` unchanged |
| Call sites converted | L6431 + L6433 (both `getVisibleUserIds` calls in same route) |

---

## Security Checks

| Check | Result |
|---|---|
| `getVisibleUserIds` no longer used in Phase 6B-4B routes | Confirmed — all 6 Phase 6B-4B call sites eliminated; verified via grep |
| Tenant A cannot see Tenant B portfolio-derived sector overlay | Yes — `getSnapshotsByTenantId(tenantId)` restricts holdings overlay to active tenant |
| Tenant A cannot see which stocks Tenant B holds (insider-activity) | Yes — `getPortfolios(undefined, tenantId)` restricts ticker list to active tenant's equity portfolios |
| Tenant A cannot see Tenant B's portfolio/watchlist stocks (earnings) | Yes — `getPortfolios(undefined, tenantId)` + `getWatchlist(undefined, tenantId)` both scoped |
| Tenant A's correlation matrix contains only Tenant A's holdings | Yes — `getPortfolios(undefined, tenantId)` + `getSnapshotsByTenantId(tenantId)` |
| Unauthenticated caller cannot hit any of the 4 routes | Yes — `resolveActiveTenantId` returns 401 on all 4 |
| `sector-heatmap` `_req`/`req` variable name bug fixed | Yes — handler signature changed to `async (req: Request, res: Response)`; `holdingsBySector` overlay now works |
| Global/public market data still returned globally | Yes — sector prices, NSE board meetings, Yahoo Finance earnings, insider price data are all public fetches, unchanged |
| Existing Default Workspace data still appears | Yes — null passthrough in `assertRecordBelongsToTenant` preserved; `getSnapshotsByTenantId` and `getPortfolios(undefined, tenantId)` return records with matching `tenant_id`. Pre-Phase-5 records with `tenant_id = null` will not appear in tenant-scoped responses — same behaviour as prior phases |
| App starts cleanly | Yes — `[express] fully initialized and ready` confirmed; `/api/dashboard` serving 304 with real data; no errors |
| RLS not enabled | Confirmed |
| `tenant_id` remains nullable | Confirmed |
| No UI changes | Confirmed — zero frontend files modified |
| No business data deleted or modified | Confirmed |

---

## `getVisibleUserIds` Call Count Summary

| Phase | Sites removed |
|---|---|
| Phase 6B-1 | 21 |
| Phase 6B-2 | 6 |
| Phase 6B-3 | 7 |
| Phase 6B-4A | 1 |
| Phase 6B-4B | 6 |
| **Total removed** | **41** |
| Remaining | **14 lines / 9 call sites** |

---

## Remaining `getVisibleUserIds` Call Sites After Phase 6B-4B

### Phase 6B-4C — MF Decision-Engine / Bulk-Refresh / Run-Checkpoint

| Line | Route | Notes |
|---|---|---|
| 3686, 3693 | `POST /api/mf-data/bulk-refresh` | `getPortfolios` + `getSnapshotsByUserIds`; needs `resolveActiveTenantId` + `getSnapshotsByTenantId` |
| 5382 | `POST /api/mf-decision-engine` | Calls `storage.getVisibleUserIds` directly (not wrapper); `buildMfFundInputs` needs `tenantId?` parameter |
| 7547 | `POST /api/mf-performance-trackers/:id/run-checkpoint` | No auth guard today; needs `resolveActiveTenantId` + `assertRecordBelongsToTenant(tracker)` |

### Phase 6B-4D — CAS PDF PAN Auto-Try

| Line | Route | Notes |
|---|---|---|
| 869 | `POST /api/import/holdings` | `getEntities(getVisibleUserIds(req))` for PAN auto-try; use `getEntities(undefined, tenantId)` |
| 1139 | `POST /api/import/cas-pdf` (variant 2) | Same pattern |
| 6677 | `POST /api/import/cas-pdf` (variant 3) | Same pattern |

### Phase 6B-4E — Group B Cleanup / Safe Defer

| Line | Route | Notes |
|---|---|---|
| 693 | `GET /api/portfolios/:id` | Entity name label; `tenantId` already in scope; trivial fix |
| 754 | `GET /api/portfolios/:id/summary` | Same |
| 1539 | `GET /api/snapshots/:id/classification` | Replace `getPortfolios(visibleIds).find(id)` with `getPortfolio(id)` directly |
| 1900, 1923, 1938 | `GET /api/companies/bulk-metrics` | **Intentionally deferred** — global public-data cache; tenant-scoping would multiply Yahoo Finance API calls with no security benefit |

---

## Confirmations

- **RLS not enabled**: Confirmed
- **`tenant_id` remains nullable**: Confirmed
- **No UI changes**: Confirmed — zero frontend files modified
- **No business data deleted or modified**: Confirmed
- **`getVisibleUserIds` function itself**: NOT removed — still needed for Phases 6B-4C through 6B-4E
- **Null passthrough**: NOT removed — intact throughout
- **App starts cleanly**: Confirmed — `[express] fully initialized and ready`

---

## Remaining Risks

1. **`POST /api/mf-performance-trackers/:id/run-checkpoint`** (L7547) is the only remaining route with **no authentication guard at all** — any unauthenticated caller can trigger it and receive cross-tenant portfolio data. Highest priority for Phase 6B-4C.

2. **`POST /api/mf-decision-engine`** (L5382) calls `storage.getVisibleUserIds` directly, bypassing the wrapper. It also has no `resolveActiveTenantId` guard. Cross-tenant MF holdings are passed to the decision engine.

3. **`POST /api/mf-data/bulk-refresh`** (L3686/3693) can refresh NAV data using cross-tenant portfolio/snapshot data. No auth guard.

4. **Pre-Phase-5 records** with `tenant_id = null` remain invisible to all tenants in the new scoped list responses across all Phase 6B routes. A backfill of `tenant_id` from user/group membership would restore them.

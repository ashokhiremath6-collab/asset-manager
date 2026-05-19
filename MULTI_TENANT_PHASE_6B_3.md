# Multi-Tenant Phase 6B-3 — Implementation Record

**Date**: 2026-05-19  
**Status**: COMPLETE  
**Scope**: Private investments, private equity funds, simulation portfolios — all verbs  
**RLS**: NOT enabled  
**tenant_id nullability**: NOT changed (remains nullable)  
**UI**: NOT changed  
**Business data**: NOT deleted or modified

---

## Files Changed

| File | Type of Change |
|---|---|
| `server/storage.ts` | Added `tenantId?` fast-path to `getSimulationPortfolios` interface + implementation |
| `server/routes.ts` | Converted 22 routes (7 PI + 7 PE + 8 Simulation) — 7 `getVisibleUserIds` call sites eliminated |

---

## Storage Methods Added / Modified

### `getSimulationPortfolios` — added `tenantId?` fast-path

`getPrivateInvestments` and `getPrivateEquityFunds` already had `tenantId` fast-paths from Phase 6B-1. No changes needed there.

**IStorage interface** (line 162):
```typescript
getSimulationPortfolios(userId?: UserIdFilter, tenantId?: string): Promise<SimulationPortfolio[]>;
```

**Implementation** (line 827):
```typescript
async getSimulationPortfolios(userId?: UserIdFilter, tenantId?: string): Promise<SimulationPortfolio[]> {
  if (tenantId) return db.select().from(simulationPortfolios)
    .where(eq(simulationPortfolios.tenantId, tenantId))
    .orderBy(desc(simulationPortfolios.createdAt));
  // userId fallback + no-filter fallback preserved
}
```

---

## Routes Changed

### Private Investments — 7 routes

#### `GET /api/private-investments`

| Field | Value |
|---|---|
| Old | `getVisibleUserIds(req)` → `getPrivateInvestments(visibleIds)` |
| New | `resolveActiveTenantId` → `getPrivateInvestments(undefined, tenantId)` |
| Ownership check | Storage layer — `WHERE tenant_id = activeTenantId` |
| Response shape preserved | Yes |

#### `GET /api/private-investments/summary`

| Field | Value |
|---|---|
| Old | `getVisibleUserIds` → `getPrivateInvestments(visibleIds)` + `getEntities(visibleIds)` |
| New | `resolveActiveTenantId` → `getPrivateInvestments(undefined, tenantId)` + `getEntities(undefined, tenantId)` |
| Ownership check | Storage layer |
| Response shape preserved | Yes — totalInvestments, activeCount, exitedCount, totalInvested, overallMoic, entityGroups |

#### `GET /api/private-investments/:id`

| Field | Value |
|---|---|
| Old | No auth; no tenant check |
| New | `resolveActiveTenantId` → fetch → `assertRecordBelongsToTenant(inv, tenantId, res)` |
| Ownership check | `assertRecordBelongsToTenant` — 404 on cross-tenant or missing record |
| Response shape preserved | Yes |

#### `POST /api/private-investments`

| Field | Value |
|---|---|
| Old | No auth; no role; no tenantId stamped |
| New | `resolveActiveTenantId` + `checkTenantRole(analyst)` + `tenantId` stamped on create |
| Frontend tenantId ignored | Yes — body is destructured field-by-field; no `tenantId` field assigned |
| Response shape preserved | Yes |

#### `PATCH /api/private-investments/:id`

| Field | Value |
|---|---|
| Old | No auth; no role; no tenant check |
| New | `resolveActiveTenantId` + `checkTenantRole(analyst)` + fetch + `assertRecordBelongsToTenant` |
| Frontend tenantId ignored | Yes — PATCH copies only specific named fields; `tenantId` is not among them |
| Response shape preserved | Yes |

#### `DELETE /api/private-investments/:id`

| Field | Value |
|---|---|
| Old | No auth; no role; no tenant check — any caller could delete any record |
| New | `resolveActiveTenantId` + `checkTenantRole(analyst)` + fetch + `assertRecordBelongsToTenant` + delete |
| Ownership check | `assertRecordBelongsToTenant(inv, tenantId, res)` — 404 on cross-tenant |
| Response shape preserved | Yes — `{ ok: true }` |

#### `POST /api/private-investments/bulk-create`

| Field | Value |
|---|---|
| Old | No auth; no role; `getVisibleUserIds` called inside loop on every iteration for dedup |
| New | `resolveActiveTenantId` + `checkTenantRole(analyst)` + pre-load `allExistingInvestments` once before loop; loop uses in-memory find; `tenantId` stamped on new creates |
| Performance improvement | Pre-load eliminates N DB round-trips (one per investment) |
| Response shape preserved | Yes — `{ imported, investments }` |

---

### Private Equity Funds — 7 routes

#### `GET /api/private-equity`

| Field | Value |
|---|---|
| Old | `getVisibleUserIds` → `getPrivateEquityFunds(visibleIds)` |
| New | `resolveActiveTenantId` → `getPrivateEquityFunds(undefined, tenantId)` |
| Ownership check | Storage layer |
| Response shape preserved | Yes |

#### `GET /api/private-equity/summary`

| Field | Value |
|---|---|
| Old | `getVisibleUserIds` → `getPrivateEquityFunds(visibleIds)` |
| New | `resolveActiveTenantId` → `getPrivateEquityFunds(undefined, tenantId)` |
| Ownership check | Storage layer |
| Response shape preserved | Yes — totalFunds, activeFunds, totalCommitted, totalCalled, totalDistributed, totalNav, uncalledCapital, overallTvpi, overallDpi |

#### `GET /api/private-equity/:id`

| Field | Value |
|---|---|
| Old | No auth; no tenant check |
| New | `resolveActiveTenantId` → fetch → `assertRecordBelongsToTenant(fund, tenantId, res)` |
| Ownership check | 404 on cross-tenant |
| Response shape preserved | Yes |

#### `POST /api/private-equity`

| Field | Value |
|---|---|
| Old | No auth; no role; no tenantId stamped; entire `req.body` spread to create |
| New | `resolveActiveTenantId` + `checkTenantRole(analyst)` + explicit `{ tenantId: _t, ...data } = req.body` strip + `tenantId` stamped on create |
| Frontend tenantId ignored | Yes — explicitly stripped from body before create |
| Response shape preserved | Yes |

#### `PATCH /api/private-equity/:id`

| Field | Value |
|---|---|
| Old | No auth; no role; no tenant check; entire `req.body` spread to update |
| New | `resolveActiveTenantId` + `checkTenantRole(analyst)` + `assertRecordBelongsToTenant` + explicit `{ tenantId: _t, ...data } = req.body` strip |
| Frontend tenantId ignored | Yes — explicitly stripped before update |
| Response shape preserved | Yes |

#### `DELETE /api/private-equity/:id`

| Field | Value |
|---|---|
| Old | No auth; no role; no tenant check |
| New | `resolveActiveTenantId` + `checkTenantRole(analyst)` + fetch + `assertRecordBelongsToTenant` + delete |
| Ownership check | 404 on cross-tenant |
| Response shape preserved | Yes |

#### `POST /api/private-equity/bulk-create`

| Field | Value |
|---|---|
| Old | No auth; no role; `getVisibleUserIds` inside loop per fund for dedup |
| New | `resolveActiveTenantId` + `checkTenantRole(analyst)` + pre-load `allExistingFunds` once; `tenantId` stamped on creates |
| Performance improvement | Pre-load eliminates N DB round-trips |
| Response shape preserved | Yes — `{ imported, funds }` |

---

### Simulation Portfolios — 8 routes (including holdings sub-routes)

#### `GET /api/simulations`

| Field | Value |
|---|---|
| Old | `getVisibleUserIds` → `getSimulationPortfolios(visibleIds)` |
| New | `resolveActiveTenantId` → `getSimulationPortfolios(undefined, tenantId)` |
| Ownership check | Storage layer — `WHERE tenant_id = activeTenantId` |
| Response shape preserved | Yes — summaries with holdingsCount, totalInvested |

#### `GET /api/simulations/:id`

| Field | Value |
|---|---|
| Old | No auth; no tenant check |
| New | `resolveActiveTenantId` → fetch → `assertRecordBelongsToTenant(portfolio, tenantId, res)` |
| Ownership check | 404 on cross-tenant |
| Response shape preserved | Yes — portfolio, enriched holdings, summary |

#### `POST /api/simulations`

| Field | Value |
|---|---|
| Old | No auth; no role; no tenantId stamped |
| New | `resolveActiveTenantId` + `checkTenantRole(analyst)` + `tenantId` stamped; only `name/theme/description/currency` from body (explicit destructuring) |
| Frontend tenantId ignored | Yes — destructured fields exclude tenantId |
| Response shape preserved | Yes |

#### `PATCH /api/simulations/:id`

| Field | Value |
|---|---|
| Old | No auth; no role; no tenant check |
| New | `resolveActiveTenantId` + `checkTenantRole(analyst)` + fetch + `assertRecordBelongsToTenant` before update |
| Frontend tenantId ignored | Yes — only `name/theme/description/currency` copied to updateData |
| Response shape preserved | Yes |

#### `DELETE /api/simulations/:id`

| Field | Value |
|---|---|
| Old | No auth; no role; no tenant check |
| New | `resolveActiveTenantId` + `checkTenantRole(analyst)` + fetch + `assertRecordBelongsToTenant` + delete |
| Ownership check | 404 on cross-tenant |
| Response shape preserved | Yes |

#### `POST /api/simulations/:id/holdings`

| Field | Value |
|---|---|
| Old | Fetched portfolio but had no tenant check on it |
| New | `resolveActiveTenantId` + `checkTenantRole(analyst)` + fetch portfolio + `assertRecordBelongsToTenant(portfolio, tenantId, res)` |
| Ownership check | Parent portfolio must belong to active tenant before holding is created |
| Response shape preserved | Yes |

#### `PATCH /api/simulations/holdings/:holdingId`

| Field | Value |
|---|---|
| Old | No auth; no role; no tenant check |
| New | `resolveActiveTenantId` + `checkTenantRole(analyst)` + fetch holding + fetch parent portfolio + `assertRecordBelongsToTenant(parentPortfolio, tenantId, res)` |
| Ownership check | Parent portfolio tenant check — 404 on cross-tenant |
| Response shape preserved | Yes |

#### `DELETE /api/simulations/holdings/:holdingId`

| Field | Value |
|---|---|
| Old | No auth; no role; no tenant check |
| New | `resolveActiveTenantId` + `checkTenantRole(analyst)` + fetch holding + fetch parent portfolio + `assertRecordBelongsToTenant` + delete |
| Ownership check | Parent portfolio tenant check — 404 on cross-tenant |
| Response shape preserved | Yes |

---

## Security Checks

| Check | Result |
|---|---|
| `getVisibleUserIds` no longer used in Phase 6B-3 routes | Confirmed — all 7 Phase 6B-3 call sites eliminated; verified via grep |
| Tenant A cannot list Tenant B private investments | Yes — `getPrivateInvestments(undefined, tenantId)` filters at storage layer |
| Tenant A cannot list Tenant B PE funds | Yes — `getPrivateEquityFunds(undefined, tenantId)` |
| Tenant A cannot list Tenant B simulation portfolios | Yes — `getSimulationPortfolios(undefined, tenantId)` |
| Tenant A cannot GET detail of Tenant B records | Yes — `assertRecordBelongsToTenant` returns 404 on cross-tenant for all `:id` routes |
| Tenant A cannot create data into another tenant | Yes — `tenantId` stamped server-side from session; frontend value stripped or ignored |
| Tenant A cannot update Tenant B records | Yes — all PATCH routes fetch + ownership-verify before update |
| Tenant A cannot delete Tenant B records | Yes — all DELETE routes fetch + ownership-verify before delete |
| Viewer cannot create / update / delete | Yes — `checkTenantRole(req, res, tenantId, "analyst")` returns 403 for viewer role |
| `tenantId` / `tenant_id` from frontend is ignored | Yes — PI POST/PATCH: field-by-field copy excludes tenantId; PE POST/PATCH: explicit `{ tenantId: _t, ...data }` strip; Simulation POST/PATCH: destructuring excludes tenantId |
| Bulk-create routes now scoped + stamped | Yes — both PI and PE bulk-create require auth + analyst role, use tenant-scoped dedup, stamp tenantId on new records |
| Existing Default Workspace data still appears | Yes — `assertRecordBelongsToTenant` null passthrough kept; records with `tenant_id = null` pass through |
| App starts cleanly | Yes — `[express] fully initialized and ready` confirmed, no TypeScript errors |
| RLS not enabled | Confirmed |
| `tenant_id` remains nullable | Confirmed |
| No UI changes | Confirmed — zero frontend files modified |
| No business data deleted or modified | Confirmed |

---

## Remaining `getVisibleUserIds` Call Sites After Phase 6B-3

### Phase 6B-4

| Line | Route / Location |
|---|---|
| L3686 | `POST /api/mf-data/bulk-refresh` (getPortfolios) |
| L3693 | `POST /api/mf-data/bulk-refresh` (getSnapshotsByUserIds) |
| L5382 | `POST /api/mf-decision-engine` |
| L5980 | `GET /api/market/sector-heatmap` (holdings overlay) |
| L6005 | `GET /api/market/insider-activity` |
| L6091 | `GET /api/market/earnings` |
| L6133 | `GET /api/market/earnings` (watchlist branch) |
| L6431 | `GET /api/analytics/correlation` (getPortfolios) |
| L6433 | `GET /api/analytics/correlation` (getSnapshotsByUserIds) |
| L6528 | `GET /api/ai-insights` |
| L7531 | Inside `POST /api/mf-performance-trackers/:id/run-checkpoint` |

### Safe to Defer — Group B (display enrichment inside already-protected routes)

| Line | Location | Reason |
|---|---|---|
| L693 | Entity name lookup inside `GET /api/portfolios/:id` | Portfolio already tenant-verified; display-only |
| L754 | Entity name lookup inside `GET /api/portfolios/:id/summary` | Same |
| L1539 | Market field inside `GET /api/snapshots/:id/performance` | Not a gating check |
| L1900/1923/1938 | `GET /api/companies/bulk-metrics` | Global reference table; no sensitive data gate |

### Group C — CAS PDF PAN auto-try (assessed, deferred)

| Line | Location |
|---|---|
| L869 | `POST /api/import/cas-pdf` attempt 1 |
| L1139 | `POST /api/import/cas-pdf` attempt 2 |
| L6661 | `POST /api/import/cas-pdf` attempt 3 |

---

## `getVisibleUserIds` Call Count Summary

| Phase | Sites removed |
|---|---|
| Phase 6B-1 | 21 |
| Phase 6B-2 | 6 |
| Phase 6B-3 | 7 |
| **Total removed** | **34** |
| Remaining | ~18 (Phase 6B-4: 11, Group B: 4, Group C: 3) |

---

## Confirmations

- **RLS not enabled**: Confirmed
- **`tenant_id` remains nullable**: Confirmed
- **No UI changes**: Confirmed
- **No business data deleted or modified**: Confirmed
- **`getVisibleUserIds` function itself**: NOT removed — still needed for Phase 6B-4
- **Null passthrough**: NOT removed
- **App starts cleanly**: Confirmed — `[express] fully initialized and ready`

---

## Remaining Risks

1. **`GET /api/private-investments/import`** and **`POST /api/private-equity/import`** (the file-upload parse routes that return extracted data for preview, not for saving) were NOT converted — they don't write to the DB and don't call `getVisibleUserIds`. They're parse-only endpoints that return candidate data to the UI; the actual save happens via `bulk-create`. They currently have no auth guard, which is a separate open item but out of Phase 6B-3 scope.

2. **`GET /api/simulations/search-stock`** has no auth guard — it's a Yahoo Finance proxy for stock search. No tenant data exposed; deferred.

3. **Pre-Phase-5 simulation/PI/PE records** with `tenant_id = null` will pass through `assertRecordBelongsToTenant` (null passthrough) but will NOT appear in list routes (which now filter `WHERE tenant_id = activeTenantId`). A backfill setting `tenant_id` from user_id via tenant membership would restore them.

4. **Phase 6B-4 routes** (`sector-heatmap`, `insider-activity`, `earnings`, `correlation`, `ai-insights`, `mf-decision-engine`, `bulk-refresh`, `run-checkpoint`) still expose cross-tenant portfolio/snapshot data. Priority to complete in Phase 6B-4.

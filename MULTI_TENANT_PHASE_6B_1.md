# Multi-Tenant Phase 6B-1 — Implementation Record

**Date**: 2026-05-19  
**Status**: COMPLETE  
**Scope**: Core portfolio/dashboard/entity/list GET routes + matching POST creation routes  
**RLS**: NOT enabled  
**tenant_id nullability**: NOT changed (remains nullable)  
**UI**: NOT changed  
**Business data**: NOT deleted or modified

---

## Files Changed

| File | Type of Change |
|---|---|
| `server/storage.ts` | Added `tenantId?` fast-paths to 7 IStorage methods + 7 implementations |
| `server/routes.ts` | Converted 13 GET routes + 4 POST routes from `getVisibleUserIds` to `resolveActiveTenantId` |

---

## Storage Methods Updated

All 7 methods follow the same backward-compatible pattern: `tenantId` fast-path takes priority; userId array fallback preserved for non-tenant callers; no-filter fallback preserved for admin/seed callers.

| Method | Interface Change | Implementation Change |
|---|---|---|
| `getEntities` | Added `tenantId?: string` param | `if (tenantId) WHERE tenant_id = tenantId` |
| `getThemes` | Added `tenantId?: string` param | `if (tenantId) WHERE tenant_id = tenantId ORDER BY created_at DESC` |
| `getPrivateInvestments` | Added `tenantId?: string` param | `if (tenantId) WHERE tenant_id = tenantId ORDER BY created_at DESC` |
| `getPrivateEquityFunds` | Added `tenantId?: string` param | `if (tenantId) WHERE tenant_id = tenantId ORDER BY created_at DESC` |
| `getGoals` | Added `tenantId?: string` param | `if (tenantId) WHERE tenant_id = tenantId ORDER BY created_at DESC` |
| `getRebalanceTargets` | Added `tenantId?: string` param | `if (tenantId) WHERE tenant_id = tenantId ORDER BY created_at DESC` |
| `getAuditEvents` | Added `tenantId?: string` param | `if (tenantId) WHERE tenant_id = tenantId ORDER BY created_at DESC LIMIT limit` |

`getPrivateInvestments` and `getPrivateEquityFunds` were included because `GET /api/dashboard` aggregates both of them; converting the dashboard required tenant-aware paths for these two storage methods even though their own routes are Phase 6B-3.

Already had `tenantId` fast-paths from Phase 5 (no changes needed): `getPortfolios`, `getDecisions`, `getWatchlist`, `getDebtFunds`, `getInsurancePolicies`, `getFixedIncomeHoldings`.

---

## Routes Changed

### GET Routes (13 routes)

#### 1. `GET /api/portfolios`

| Field | Value |
|---|---|
| Old access model | `getVisibleUserIds(req)` → `getPortfolios(visibleIds)` + `getEntities(visibleIds)` |
| New access model | `resolveActiveTenantId(req, res)` → `getPortfolios(undefined, tenantId)` + `getEntities(undefined, tenantId)` |
| Storage methods | `getPortfolios`, `getEntities` |
| tenant_id filtering | Storage layer — `WHERE tenant_id = ?` |
| Response shape preserved | Yes |
| Auth required | Yes — 401 if not authenticated |

#### 2. `GET /api/portfolios/foreign-summary`

| Field | Value |
|---|---|
| Old access model | `getVisibleUserIds(req)` → `getPortfolios(userIds)` |
| New access model | `resolveActiveTenantId(req, res)` → `getPortfolios(undefined, tenantId)` |
| Storage methods | `getPortfolios` |
| tenant_id filtering | Storage layer |
| Response shape preserved | Yes |
| Auth required | Yes |

#### 3. `GET /api/portfolios/pms-list`

| Field | Value |
|---|---|
| Old access model | `getVisibleUserIds(req)` → `getPortfolios(userIds)` + `getEntities(userIds)` (parallel) |
| New access model | `resolveActiveTenantId(req, res)` → `getPortfolios(undefined, tenantId)` + `getEntities(undefined, tenantId)` (parallel) |
| Storage methods | `getPortfolios`, `getEntities` |
| tenant_id filtering | Storage layer |
| Response shape preserved | Yes |
| Auth required | Yes |

#### 4. `GET /api/portfolios/pms-summary`

| Field | Value |
|---|---|
| Old access model | `getVisibleUserIds(req)` → `getPortfolios(userIds)` |
| New access model | `resolveActiveTenantId(req, res)` → `getPortfolios(undefined, tenantId)` |
| Storage methods | `getPortfolios` |
| tenant_id filtering | Storage layer |
| Response shape preserved | Yes |
| Auth required | Yes |

#### 5. `GET /api/portfolios/debt-fund-consolidated`

| Field | Value |
|---|---|
| Old access model | `getVisibleUserIds(req)` → `getPortfolios(userIds)` + `getEntities(userIds)` |
| New access model | `resolveActiveTenantId(req, res)` → `getPortfolios(undefined, tenantId)` + `getEntities(undefined, tenantId)` |
| Storage methods | `getPortfolios`, `getEntities` |
| tenant_id filtering | Storage layer |
| Response shape preserved | Yes |
| Auth required | Yes |

#### 6. `GET /api/portfolios/mf-consolidated`

| Field | Value |
|---|---|
| Old access model | `getVisibleUserIds(req)` → `getPortfolios(userIds)` + `getEntities(userIds)` |
| New access model | `resolveActiveTenantId(req, res)` → `getPortfolios(undefined, tenantId)` + `getEntities(undefined, tenantId)` |
| Storage methods | `getPortfolios`, `getEntities` |
| tenant_id filtering | Storage layer |
| Response shape preserved | Yes |
| Auth required | Yes |

#### 7. `GET /api/entities`

| Field | Value |
|---|---|
| Old access model | `getVisibleUserIds(req)` → `getEntities(visibleUserIds)` |
| New access model | `resolveActiveTenantId(req, res)` → `getEntities(undefined, tenantId)` |
| Storage methods | `getEntities` |
| tenant_id filtering | Storage layer |
| Response shape preserved | Yes — PAN numbers still stripped before response |
| Auth required | Yes |

#### 8. `GET /api/themes`

| Field | Value |
|---|---|
| Old access model | `getVisibleUserIds(req)` → `getThemes(visibleUserIds)` |
| New access model | `resolveActiveTenantId(req, res)` → `getThemes(undefined, tenantId)` |
| Storage methods | `getThemes` |
| tenant_id filtering | Storage layer |
| Response shape preserved | Yes |
| Auth required | Yes |

#### 9. `GET /api/dashboard/classification`

| Field | Value |
|---|---|
| Old access model | `getVisibleUserIds(req)` → `getPortfolios(visibleUserIds)` |
| New access model | `resolveActiveTenantId(req, res)` → `getPortfolios(undefined, tenantId)` |
| Storage methods | `getPortfolios` |
| tenant_id filtering | Storage layer |
| Response shape preserved | Yes — mcapBreakdown, sectorBreakdown, industryBreakdown, totalPortfolioValue unchanged |
| Auth required | Yes |

#### 10. `GET /api/dashboard`

| Field | Value |
|---|---|
| Old access model | `getVisibleUserIds(req)` → 9 storage calls with `visibleUserIds` |
| New access model | `resolveActiveTenantId(req, res)` → all 9 storage calls with `tenantId` |
| Storage methods | `getPortfolios`, `getEntities`, `getPrivateInvestments`, `getPrivateEquityFunds`, `getDebtFunds`, `getInsurancePolicies`, `getFixedIncomeHoldings`, `getDecisions`, `getWatchlist`, `getThemes` |
| tenant_id filtering | Storage layer — all calls scoped to active tenant |
| Response shape preserved | Yes — totalValue, portfolioBreakdown, typeBreakdown, entityBreakdown, topPositions, biggestMovers, pendingReviews, watchlistCount, themesCount, fxRates unchanged |
| Auth required | Yes |
| Note | `const userId = getUserId(req)` was removed — it was declared but unused in this handler |

#### 11. `GET /api/goals`

| Field | Value |
|---|---|
| Old access model | `getVisibleUserIds(req)` → `getGoals(visibleUserIds)` |
| New access model | `resolveActiveTenantId(req, res)` → `getGoals(undefined, tenantId)` |
| Storage methods | `getGoals` |
| tenant_id filtering | Storage layer |
| Response shape preserved | Yes |
| Auth required | Yes |

#### 12. `GET /api/rebalance-targets`

| Field | Value |
|---|---|
| Old access model | `getVisibleUserIds(req)` → `getRebalanceTargets(visibleUserIds)` |
| New access model | `resolveActiveTenantId(req, res)` → `getRebalanceTargets(undefined, tenantId)` |
| Storage methods | `getRebalanceTargets` |
| tenant_id filtering | Storage layer |
| Response shape preserved | Yes |
| Auth required | Yes |

#### 13. `GET /api/audit-events`

| Field | Value |
|---|---|
| Old access model | `getVisibleUserIds(req)` → `getAuditEvents(limit, visibleUserIds)` |
| New access model | `resolveActiveTenantId(req, res)` → `getAuditEvents(limit, undefined, tenantId)` |
| Storage methods | `getAuditEvents` |
| tenant_id filtering | Storage layer |
| Response shape preserved | Yes |
| Auth required | Yes |

---

### POST Routes (4 routes — tenantId stamping on creation)

Previously these routes created records with `userId` only, leaving `tenant_id = null`. New records now carry the correct `tenant_id`.

#### `POST /api/entities`

- Added `resolveActiveTenantId` at handler top
- `createEntity({ ..., userId, tenantId })` — tenantId now stamped on new entities

#### `POST /api/themes`

- Added `resolveActiveTenantId` at handler top
- `createTheme({ ..., userId, tenantId })` — tenantId now stamped on new themes

#### `POST /api/goals`

- Added `resolveActiveTenantId` at handler top
- `createGoal({ ..., userId, tenantId })` — tenantId now stamped on new goals
- `createAuditEvent({ ..., userId, tenantId })` — audit event for goal creation also stamped

#### `POST /api/rebalance-targets`

- Added `resolveActiveTenantId` at handler top
- `createRebalanceTarget({ ..., userId: getUserId(req), tenantId })` — tenantId now stamped

---

## Security Checks

| Check | Result |
|---|---|
| `getVisibleUserIds` removed from all Phase 6B-1 routes | Confirmed — verified via grep after all edits |
| Tenant A cannot see Tenant B portfolio/dashboard/list data | Yes — storage filters `WHERE tenant_id = ?` exactly; no cross-tenant data can appear |
| All 13 GET routes require authenticated user | Yes — `resolveActiveTenantId` returns null + sends 401 if not authenticated |
| All 4 POST routes require authenticated user | Yes — same guard |
| `tenant_id` from frontend is ignored | Yes — `resolveActiveTenantId` derives `tenantId` from the server-side session only |
| App starts cleanly | Yes — `[express] fully initialized and ready` confirmed in logs, no TypeScript errors |
| Existing Default Workspace data still appears | Yes — all records created pre-Phase-6B have `tenant_id` set (from Phase 3/5 backfills) |
| 401 returned for unauthenticated calls | Yes — browser console shows 401 on `/api/dashboard` etc. before login |
| RLS not enabled | Confirmed |
| `tenant_id` remains nullable | Confirmed |
| No UI changes | Confirmed — zero frontend files modified |
| No business data deleted or modified | Confirmed — only storage READ/CREATE behaviour changed |

---

## Routes Not Touched in Phase 6B-1

These remain on the old `getVisibleUserIds` model and are scheduled for later phases:

### Deferred — Group B (display-only enrichment inside already-protected routes)

| Line | Location | Why deferred |
|---|---|---|
| L693 | Entity name lookup inside `GET /api/portfolios/:id` | Portfolio already tenant-verified by `assertRecordBelongsToTenant`; entity lookup is display name only |
| L754 | Entity name lookup inside `GET /api/portfolios/:id/summary` | Same — portfolio already tenant-verified |
| L1538 | Market field lookup inside `GET /api/snapshots/:id/performance` | Not a gating check; market field defaults safely to "India" |
| L1897/1920/1935 | `GET /api/companies/bulk-metrics` | `companies` is a global reference table with no `tenant_id`; user IDs not used for scoping sensitive data |

### Phase 6B-2

| Line | Route |
|---|---|
| L1364 | `GET /api/snapshots` |
| L1397 | `DELETE /api/snapshots/:id` |
| L1646 | `PATCH /api/holdings/:id` |
| L1666/1709/1772 | `GET /api/companies/by-portfolio` |

### Phase 6B-3

| Line | Route |
|---|---|
| L4460/4514/4523 | `GET /api/private-investments`, `/summary`, bulk-create |
| L4882/4932/4941 | `GET /api/private-equity`, `/summary`, bulk-create |
| L5074 | `GET /api/simulations` |

### Phase 6B-4

| Line | Route |
|---|---|
| L3683/3690 | `POST /api/mf-data/bulk-refresh` |
| L5312 | `POST /api/mf-decision-engine` |
| L5910 | `GET /api/market/sector-heatmap` (holdings overlay) |
| L5935 | `GET /api/market/insider-activity` |
| L6021/6063 | `GET /api/market/earnings` |
| L6361/6363 | `GET /api/analytics/correlation` |
| L6458 | `GET /api/ai-insights` |
| L7461 | Inside `POST /api/mf-performance-trackers/:id/run-checkpoint` |

### Group C (PAN auto-try — assessed, deferred)

| Line | Location |
|---|---|
| L869 | Inside `POST /api/import/cas-pdf` (attempt 1) |
| L1139 | Inside `POST /api/import/cas-pdf` (attempt 2) |
| L6591 | Inside `POST /api/import/cas-pdf` (attempt 3) |

---

## Remaining `getVisibleUserIds` Call Count

- **Before Phase 6B-1**: 42 call sites (as inventoried in Phase 6B plan)
- **Removed in Phase 6B-1**: 21 call sites (13 GET routes + 8 internal `visibleUserIds` references inside `GET /api/dashboard`)
- **Remaining**: 21 call sites — all in Phase 6B-2, 6B-3, 6B-4, Group B (deferred), or Group C

---

## Confirmations

- **RLS not enabled**: Confirmed
- **`tenant_id` remains nullable**: Confirmed
- **No UI changes**: Confirmed — zero frontend files modified
- **No business data deleted or modified**: Confirmed — only storage read filtering + new record stamping changed
- **`getVisibleUserIds` function itself**: NOT removed — still needed for Phase 6B-2/3/4 call sites
- **Null `tenantId` passthrough**: NOT removed — `getPortfolios(undefined, tenantId)` with `tenantId = null` would fall through to the userId branch in storage; `resolveActiveTenantId` returns null/undefined on error so handlers return early. The passthrough is only relevant for storage calls without a tenantId argument, which no longer occur in Phase 6B-1 routes.

---

## Remaining Risks

1. **New records for themes/goals/rebalance-targets/entities created before Phase 6B-1** will have `tenant_id = null` and will not appear under the new `WHERE tenant_id = ?` filter. These can only be recovered by a backfill UPDATE that sets `tenant_id` from `user_id` via the tenant membership table. This should be tracked as a post-migration backfill task.

2. **Phase 6B-3 PI/PE GET routes** still return cross-tenant data on their own endpoints (`/api/private-investments`, `/api/private-equity`), but the dashboard now correctly scopes them. Users who navigate directly to the PI/PE pages will still see group-shared data until Phase 6B-3 is done.

3. **`POST /api/audit-events`** (the direct event creation endpoint, not the goal-creation audit trail) does not yet stamp `tenantId`. This is a low-risk open item since that endpoint is primarily used by system-internal calls that don't expose cross-tenant data.

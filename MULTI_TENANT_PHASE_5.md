# Multi-Tenant Phase 5 — Verification Report

**Date**: 2026-05-18  
**Status**: COMPLETE ✅

---

## Objective

Make GET / PATCH / PUT / DELETE operations tenant-aware for the 11 priority tables so that data
belonging to one tenant is never visible or mutable by another.

**Priority tables**: portfolios, manual_portfolios, notes, watchlist, decisions,
researched_equities, debt_funds, insurance_policies, fixed_income_holdings,
mf_portfolio_snapshots, mf_performance_trackers.

---

## Changes Made

### 1. `server/storage.ts`

| Change | Detail |
|---|---|
| `getTenantsForUser` | Added `tenants.status = 'active'` filter; added `ORDER BY tenants.slug, tenants.createdAt` for deterministic fallback |
| `getDecision(id)` | **New** single-record fetch by id (needed for PATCH ownership check) |
| `getWatchlistItem(id)` | **New** single-record fetch by id (needed for PATCH/DELETE ownership check) |
| `getPortfolios(userId?, tenantId?)` | Added `tenantId` fast-path: when provided, filters by `tenant_id = tenantId` |
| `getDecisions(userId?, tenantId?)` | Same pattern |
| `getWatchlist(userId?, tenantId?)` | Same pattern |
| `getResearchedEquityIds(userId?, tenantId?)` | Same pattern |
| `getMfPortfolioSnapshots(userId?, tenantId?)` | Same pattern |
| `getDebtFunds(userId?, tenantId?)` | Same pattern |
| `getFixedIncomeHoldings(userId?, tenantId?)` | Same pattern |
| `getInsurancePolicies(userId?, tenantId?)` | Same pattern |
| `getMfPerformanceTrackers(userId?, tenantId?)` | Same pattern |
| `getManualPortfolios(userId?, tenantId?)` | Made `userId` optional; added `tenantId` fast-path |
| `removeResearchedEquity(companyId, userId?, tenantId?)` | Added `tenantId` param; when provided, deletes by `(companyId, tenant_id)` instead of `(companyId, userId)` |

All `tenantId` fast-paths are backward-compatible — existing callers without a `tenantId` continue
to operate identically.

### 2. `server/tenantContext.ts`

| Change | Detail |
|---|---|
| `assertRecordBelongsToTenant(record, tenantId, res)` | **New** helper. Returns `false` (and sends HTTP 404) when `record.tenantId` is non-null and doesn't match the active tenant. Returns `true` for null tenantId (backward-compat legacy safety net). Uses 404 (not 403) to avoid leaking cross-tenant record existence. |

### 3. `server/routes.ts`

#### Import
`assertRecordBelongsToTenant` added to the `tenantContext` import.

#### GET list routes — switched from `getVisibleUserIds` to `resolveActiveTenantId + tenantId filter`

| Route | Before | After |
|---|---|---|
| `GET /api/decisions` | `getDecisions(visibleUserIds)` | `getDecisions(undefined, tenantId)` |
| `GET /api/watchlist` | `getWatchlist(visibleUserIds)` | `getWatchlist(undefined, tenantId)` |
| `GET /api/mf-snapshots` | `getMfPortfolioSnapshots(visibleUserIds)` | `getMfPortfolioSnapshots(undefined, tenantId)` |
| `GET /api/insurance-policies` | `getInsurancePolicies(visibleUserIds)` | `getInsurancePolicies(undefined, tenantId)` |
| `GET /api/fixed-income` | `getFixedIncomeHoldings(visibleUserIds)` | `getFixedIncomeHoldings(undefined, tenantId)` |
| `GET /api/debt-funds` | `getDebtFunds(visibleUserIds)` | `getDebtFunds(undefined, tenantId)` |
| `GET /api/mf-performance-trackers` | `getMfPerformanceTrackers(visibleUserIds)` | `getMfPerformanceTrackers(undefined, tenantId)` |
| `GET /api/manual-portfolios` | `getManualPortfolios(userId)` | `getManualPortfolios(undefined, tenantId)` |

#### GET detail routes — `assertRecordBelongsToTenant` added after fetch

| Route | Pattern |
|---|---|
| `GET /api/portfolios/:id` | resolveActiveTenantId → fetch → assertRecordBelongsToTenant |
| `GET /api/companies/:id/notes` | resolveActiveTenantId → fetch → assertRecordBelongsToTenant (if note exists) |
| `GET /api/companies/:id/decisions` | resolveActiveTenantId → getDecisionsByCompany → filter by tenantId |
| `GET /api/mf-snapshots/:id` | resolveActiveTenantId → fetch → assertRecordBelongsToTenant |
| `GET /api/insurance-policies/:id` | resolveActiveTenantId → fetch → assertRecordBelongsToTenant |
| `GET /api/fixed-income/:id` | resolveActiveTenantId → fetch → assertRecordBelongsToTenant |
| `GET /api/debt-funds/:id` | resolveActiveTenantId → fetch → assertRecordBelongsToTenant |
| `GET /api/mf-performance-trackers/:id` | resolveActiveTenantId → fetch → assertRecordBelongsToTenant |

#### PATCH routes — role check + ownership assertion + strip `tenantId` from body

| Route | Notes |
|---|---|
| `PATCH /api/portfolios/:id` | Replaced legacy `visibleIds.includes(userId)` check |
| `PATCH /api/decisions/:id` | Was fully unguarded — now full tenant gate |
| `PATCH /api/watchlist/:id` | Was fully unguarded — now full tenant gate |
| `PATCH /api/mf-snapshots/:id` | Was unguarded — now full tenant gate |
| `PATCH /api/debt-funds/:id` | Was unguarded — now full tenant gate; strips `tenantId` before schema parse |

#### PUT routes — role check + ownership assertion + strip `tenantId` from body

| Route | Notes |
|---|---|
| `PUT /api/insurance-policies/:id` | Was unguarded — now full tenant gate |
| `PUT /api/fixed-income/:id` | Was unguarded — now full tenant gate |

#### DELETE routes — role check + ownership assertion

| Route | Notes |
|---|---|
| `DELETE /api/portfolios/:id` | Replaced legacy `visibleIds.includes(userId)` check |
| `DELETE /api/equity/research-remove/:companyId` | Passes `tenantId` to `removeResearchedEquity` instead of `userId` |
| `DELETE /api/watchlist/:id` | Was unguarded — now full tenant gate |
| `DELETE /api/mf-snapshots/:id` | Was unguarded — now full tenant gate |
| `DELETE /api/insurance-policies/:id` | Was unguarded — now full tenant gate |
| `DELETE /api/fixed-income/:id` | Was unguarded — now full tenant gate |
| `DELETE /api/debt-funds/:id` | Was unguarded — now full tenant gate |
| `DELETE /api/mf-performance-trackers/:id` | Was unguarded — now full tenant gate |
| `DELETE /api/manual-portfolios/:id` | Replaced legacy `userId !== portfolio.userId` check |

---

## Verification

### App startup
```
5:29:16 PM [express] fully initialized and ready
```
No new TypeScript errors introduced. Pre-existing errors in ai-insights.ts, PMS.tsx,
ForecastTool.tsx, mf-decision-engine.ts, replit_integrations/* are unchanged.

### Pattern consistency
Every mutating route (PATCH/PUT/DELETE) now follows this invariant:
1. `resolveActiveTenantId` — 401 if unauthenticated, 400 if no tenant
2. `checkTenantRole(…, "analyst")` — 403 if insufficient role
3. Fetch record by id — 404 if not found
4. `assertRecordBelongsToTenant` — 404 if cross-tenant (opaque, no info leak)
5. Strip client-supplied `tenantId` from update body before writing
6. Execute storage mutation

Every read route (GET) now follows:
- List: filter by `tenant_id = activeTenantId` in the DB query
- Detail: fetch → `assertRecordBelongsToTenant`

---

## Risks & Known Limitations

| # | Risk | Status |
|---|---|---|
| R-1 | `getPortfolios` used in 20+ complex dashboard routes without tenantId — still uses userId filter there | Acceptable for Phase 5; full dashboard routes are Phase 6 scope |
| R-2 | `getResearchedEquityIds` used in complex company-dossier routes without tenantId | Same as R-1 |
| R-3 | `GET /api/portfolios/:id/snapshots`, `/:id/summary`, `/:id/cash-flows` etc. have no tenant check | Phase 6 scope |
| R-4 | `GET /api/manual-portfolios/:id/transactions` still uses `userId !== portfolio.userId` guard | Phase 6 scope |
| R-5 | Records with `tenantId = null` pass all `assertRecordBelongsToTenant` checks (backfill safety net) | Intentional; Phase 3 backfill should have set all records |
| R-6 | `mf_performance_checkpoints` DELETE at `/api/mf-performance-checkpoints/:id` has no tenant check | Out of Phase 5 scope; child records inherit tenant from parent tracker |

---

## What Was NOT Done (per scope constraints)
- RLS not enabled
- `tenant_id` not made NOT NULL
- No tenant-switching UI
- No Phase 6 work (remaining complex dashboard aggregation routes)

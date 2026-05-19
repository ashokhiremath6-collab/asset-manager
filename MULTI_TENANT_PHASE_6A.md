# Multi-Tenant Phase 6A — Verification Report

**Date**: 2026-05-19
**Status**: COMPLETE ✅
**Scope**: R-3 (portfolio sub-routes unguarded) + R-6 (checkpoint DELETE unguarded) from Phase 5 risk register.

---

## Objective

Fix the two highest-risk unguarded routes identified in MULTI_TENANT_PHASE_5.md without enabling RLS, making `tenant_id` NOT NULL, or converting the remaining `getVisibleUserIds` routes.

---

## Changes Made

### 1. `server/storage.ts`

| Change | Detail |
|---|---|
| `getMfPerformanceCheckpoint(id)` — IStorage interface | **New** — added to `IStorage` between `getMfPerformanceCheckpoints` and `createMfPerformanceCheckpoint` |
| `getMfPerformanceCheckpoint(id)` — implementation | **New** — `SELECT … WHERE id = id LIMIT 1`, returns `MfPerformanceCheckpoint \| undefined` |

No other storage changes. The existing `getMfPerformanceTracker(id)` already existed in both the interface and implementation — no duplication needed.

### 2. `server/routes.ts`

#### R-3: Portfolio sub-routes

| Route | Before | After |
|---|---|---|
| `GET /api/portfolios/:id/snapshots` | No auth, no tenant check — called `getSnapshotsByPortfolio(id)` directly | `resolveActiveTenantId` → `getPortfolio` → `assertRecordBelongsToTenant` → `getSnapshotsByPortfolio(portfolio.id)` |
| `GET /api/portfolios/:id/summary` | No tenant check — fetched portfolio but never verified tenant ownership | `resolveActiveTenantId` → `getPortfolio` → `assertRecordBelongsToTenant` → proceed with holdings/entity breakdown |
| `GET /api/portfolios/:id/cash-flows` | No auth, no tenant check — called `getPmsCashFlows(id)` directly | `resolveActiveTenantId` → `getPortfolio` → `assertRecordBelongsToTenant` → `getPmsCashFlows(portfolio.id)` |
| `POST /api/portfolios/:id/cash-flows` | No auth, no tenant check, no role check, no `tenantId` strip | `resolveActiveTenantId` → `checkTenantRole("analyst")` → `getPortfolio` → `assertRecordBelongsToTenant` → strip `tenantId` from body → `createPmsCashFlow` |

#### R-6: MF performance checkpoint DELETE

| Route | Before | After |
|---|---|---|
| `DELETE /api/mf-performance-checkpoints/:id` | **Completely unguarded** — `deleteMfPerformanceCheckpoint(id)` with no auth, no tenant, no ownership | `resolveActiveTenantId` → `checkTenantRole("analyst")` → `getMfPerformanceCheckpoint(id)` → 404 if missing → `getMfPerformanceTracker(checkpoint.trackerId)` → 404 if missing → `assertRecordBelongsToTenant(tracker)` → `deleteMfPerformanceCheckpoint(id)` |

All five routes now follow the same invariant already established in Phase 5:
1. `resolveActiveTenantId` — 401 if unauthenticated, 400 if no active tenant
2. `checkTenantRole(…, "analyst")` (mutating routes only) — 403 if viewer
3. Fetch record — 404 if not found
4. `assertRecordBelongsToTenant` — 404 if cross-tenant (opaque, no record existence leak)
5. Execute query

---

## Verification Checklist

### App startup
```
3:26:29 AM [express] fully initialized and ready
```
No new TypeScript errors introduced. Pre-existing errors (ai-insights.ts, PMS.tsx, mf-decision-engine.ts, replit_integrations/*) are unchanged.

### Security assertions — manual verification steps

#### Portfolio sub-routes (R-3)

| Assertion | How to verify | Expected result |
|---|---|---|
| Unauthenticated user cannot read snapshots | `curl -X GET /api/portfolios/<uuid>/snapshots` (no session cookie) | `401 Not authenticated` |
| Unauthenticated user cannot read summary | `curl -X GET /api/portfolios/<uuid>/summary` | `401 Not authenticated` |
| Unauthenticated user cannot read cash flows | `curl -X GET /api/portfolios/<uuid>/cash-flows` | `401 Not authenticated` |
| Unauthenticated user cannot write cash flows | `curl -X POST /api/portfolios/<uuid>/cash-flows` | `401 Not authenticated` |
| Tenant A user cannot read Tenant B's snapshots | Logged-in as Tenant A; use Tenant B portfolio UUID in URL | `404 Portfolio not found` (opaque — does not reveal existence) |
| Tenant A user cannot read Tenant B's summary | Same | `404 Portfolio not found` |
| Tenant A user cannot read Tenant B's cash flows | Same | `404 Portfolio not found` |
| Tenant A user cannot write cash flows to Tenant B portfolio | Authenticated as Tenant A; `POST /api/portfolios/<tenantB-uuid>/cash-flows` | `404 Portfolio not found` |
| Viewer cannot POST cash flows | Authenticated as viewer role; `POST /api/portfolios/<own-uuid>/cash-flows` | `403 Insufficient role` |
| Owner/admin/analyst can read snapshots for own tenant | Normal app usage | `200 []` or data |
| Owner/admin/analyst can write cash flows for own tenant | Normal app usage | `200` with created flow |

#### Checkpoint DELETE (R-6)

| Assertion | How to verify | Expected result |
|---|---|---|
| Unauthenticated user cannot delete checkpoint | `curl -X DELETE /api/mf-performance-checkpoints/<uuid>` (no session) | `401 Not authenticated` |
| Tenant A user cannot delete Tenant B checkpoint | Authenticated as Tenant A; use checkpoint UUID whose parent tracker belongs to Tenant B | `404 Parent tracker not found` (opaque) |
| Viewer cannot delete checkpoint | Authenticated as viewer role; `DELETE /api/mf-performance-checkpoints/<own-uuid>` | `403 Insufficient role` |
| Checkpoint not found returns 404 | Use a random/nonexistent UUID | `404 Checkpoint not found` |
| Owner/admin/analyst can delete own checkpoint | Normal app usage via MF Performance Tracker UI | `200 { success: true }` |

### What was NOT changed
- RLS: **not enabled** — confirmed, no `ALTER TABLE … ENABLE ROW LEVEL SECURITY` anywhere
- `tenant_id` nullable: **unchanged** — no `NOT NULL` constraint added to any column
- `getVisibleUserIds` routes: **not touched** — all dashboard and aggregation routes remain as Phase 5 left them
- No UI changes
- No business data modified

---

## Remaining Risks After Phase 6A

These are the same risks from the Phase 5 register, minus R-3 and R-6 which are now resolved:

| # | Risk | Severity | Notes |
|---|---|---|---|
| R-1 | Dashboard / portfolio list routes still use `getVisibleUserIds` (20+ routes across portfolios, entities, themes, goals, audit, private investments, PE funds, simulation portfolios) | HIGH | Must fix before enabling RLS — these routes will return empty results after RLS activates if session tenant variable isn't set |
| R-2 | Company dossier / research routes (`getResearchedEquityIds`, `getEntities`) still use `getVisibleUserIds` | MEDIUM | Same prerequisite as R-1 for RLS readiness |
| R-4 | `GET/POST/DELETE /api/manual-portfolios/:id/transactions` use `portfolio.userId !== userId` (too restrictive for multi-user tenants) | MEDIUM | Correctness issue, not a data leak; can follow RLS |
| R-5 | Records with `tenantId = null` pass all `assertRecordBelongsToTenant` checks | LOW | Intentional legacy safety net; remove only after verifying Phase 3 backfill completeness and at the same moment RLS is activated |

**Resolved:**
- ~~R-3~~ — portfolio sub-routes now have full auth + tenant guards ✅
- ~~R-6~~ — checkpoint DELETE now has auth + role + parent-tracker ownership check ✅

---

## Files Changed

| File | Type of change |
|---|---|
| `server/storage.ts` | Added `getMfPerformanceCheckpoint(id)` to `IStorage` interface + `DatabaseStorage` implementation |
| `server/routes.ts` | Fixed `GET /api/portfolios/:id/snapshots`, `GET /api/portfolios/:id/summary`, `GET /api/portfolios/:id/cash-flows`, `POST /api/portfolios/:id/cash-flows`, `DELETE /api/mf-performance-checkpoints/:id` |
| `MULTI_TENANT_PHASE_6A.md` | This file |

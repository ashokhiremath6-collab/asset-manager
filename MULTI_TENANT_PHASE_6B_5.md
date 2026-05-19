# Multi-Tenant Phase 6B-5 — Confirm/Import Route Hardening & Update/Delete Auth

**Date:** 2026-05-19  
**Scope:** Fix the six blockers identified in PRE_RLS_READINESS_AUDIT.md before `tenant_id NOT NULL` can be safely applied.  
**Approach:** Code-only changes — no schema migration, no RLS, no UI changes.

---

## Files Changed

| File | Changes |
|---|---|
| `server/storage.ts` | Added `getRebalanceTarget(id)` to interface and implementation |
| `server/routes.ts` | 8 routes hardened (see below) |

---

## 1. Routes Changed

### Part A — Confirm/Import Routes

#### `POST /api/snapshots/confirm`

| | Before | After |
|---|---|---|
| **Auth** | None at route level (relied on `getUserId` returning `""` for unauthed) | `resolveActiveTenantId` + `checkTenantRole("analyst")` |
| **userId** | Inlined as `getUserId(req)` mid-handler (only when portfolioId missing) | Hoisted to `const userId = getUserId(req)` at top |
| **portfolioId path** | No ownership check — any portfolioId accepted from body | Fetches portfolio, verifies `tenantId` matches active tenant (404 if not) |
| **No-portfolioId path** | `getPortfolios([userId])` — user-scoped, no tenantId stamp on new portfolio | `getPortfolios(undefined, tenantId)` — tenant-scoped; new portfolio stamped with `tenantId` |
| **resolveEntityId** | `getUserId(req)` call inside loop | Uses hoisted `userId` variable |
| **Body tenantId** | Not stripped (not present in body) | Destructured and discarded (`tenantId: _bodyTenantId`) |
| **Response shape preserved** | — | ✅ `{ snapshot, holdingsCount }` unchanged |

#### `POST /api/snapshots/confirm-wealth-register`

| | Before | After |
|---|---|---|
| **Auth** | `getUserId(req)` at top (no `isAuthenticated` check) | `resolveActiveTenantId` + `checkTenantRole("analyst")` prepended |
| **Portfolio create** | `createPortfolio({ ..., userId })` — no `tenantId` | `createPortfolio({ ..., userId, tenantId })` |
| **Response shape preserved** | — | ✅ `{ created }` array unchanged |

#### `POST /api/mutual-funds/bulk-confirm`

| | Before | After |
|---|---|---|
| **Auth** | `getUserId(req)` (no tenant resolution) | `resolveActiveTenantId` + `checkTenantRole("analyst")` at top |
| **Entity lookup** | `getEntities(userId)` | `getEntities(undefined, tenantId)` |
| **Portfolio lookup** | `getPortfolios(userId)` | `getPortfolios(undefined, tenantId)` |
| **Portfolio create** | `createPortfolio({ ..., userId })` — no `tenantId` | `createPortfolio({ ..., userId, tenantId })` |
| **Response shape preserved** | — | ✅ `{ results, totalPortfolios }` unchanged |

#### `POST /api/cas/import`

| | Before | After |
|---|---|---|
| **Auth** | No auth guard — `getUserId(req)` called inline in multiple places | `resolveActiveTenantId` + `checkTenantRole("analyst")` at top; `userId` hoisted |
| **DP portfolio lookup** | Accepted `dp.portfolioId` from body without ownership check | Verifies `tenantId` matches before using existing portfolio |
| **DP portfolio create** | `createPortfolio({ ..., userId: getUserId(req) })` | `createPortfolio({ ..., userId, tenantId })` |
| **MF portfolio lookup** | `getPortfolios(getUserId(req))` | `getPortfolios(undefined, tenantId)` |
| **MF portfolio create** | `createPortfolio({ ..., userId: getUserId(req) })` | `createPortfolio({ ..., userId, tenantId })` |
| **Debt fund dedup** | `getDebtFunds(getUserId(req))` | `getDebtFunds(undefined, tenantId)` |
| **Debt fund create** | `createDebtFund({ ..., userId: getUserId(req) })` | `createDebtFund({ ..., userId, tenantId })` |
| **Fixed income dedup** | `getFixedIncomeHoldings(getUserId(req))` | `getFixedIncomeHoldings(undefined, tenantId)` |
| **Fixed income create** | `createFixedIncomeHolding({ ..., userId: getUserId(req) })` | `createFixedIncomeHolding({ ..., userId, tenantId })` |
| **Insurance dedup** | `getInsurancePolicies(getUserId(req))` | `getInsurancePolicies(undefined, tenantId)` |
| **Insurance create** | `createInsurancePolicy({ ..., userId: getUserId(req) })` | `createInsurancePolicy({ ..., userId, tenantId })` |
| **Response shape preserved** | — | ✅ `{ imported, totalAccounts }` unchanged |

---

### Part B — Goals Update/Delete

#### `PUT /api/goals/:id`

| | Before | After |
|---|---|---|
| **Auth** | None | `resolveActiveTenantId` + `checkTenantRole("analyst")` |
| **Ownership** | None — any goal ID from URL accepted | Fetches goal, `assertRecordBelongsToTenant` verifies tenantId |
| **Body tenantId** | Passed directly to `updateGoal` | Stripped (`tenantId: _t, tenant_id: _t2`) |
| **Viewer role** | Allowed (no check) | 403 — requires at least `analyst` |
| **Cross-tenant** | Would silently update any goal | Returns 404 (no leakage) |
| **Audit event** | Created without userId/tenantId | Created with `userId` and `tenantId` |
| **Response shape preserved** | — | ✅ updated goal object unchanged |

#### `DELETE /api/goals/:id`

| | Before | After |
|---|---|---|
| **Auth** | None | `resolveActiveTenantId` + `checkTenantRole("analyst")` |
| **Ownership** | None | Fetches goal, `assertRecordBelongsToTenant` verifies tenantId |
| **Viewer role** | Allowed | 403 |
| **Cross-tenant** | Would silently delete any goal | Returns 404 |
| **Audit event** | Created without userId/tenantId | Created with `userId` and `tenantId` |
| **Response shape preserved** | — | ✅ `{ success: true }` unchanged |

---

### Part C — Rebalance Target Update/Delete

#### `PUT /api/rebalance-targets/:id`

| | Before | After |
|---|---|---|
| **Auth** | None | `resolveActiveTenantId` + `checkTenantRole("analyst")` |
| **Ownership** | None | `getRebalanceTarget(id)` + `assertRecordBelongsToTenant` |
| **Body tenantId** | Passed directly to `updateRebalanceTarget` | Stripped (`tenantId: _t, tenant_id: _t2`) |
| **Viewer role** | Allowed | 403 |
| **Cross-tenant** | Would silently update any target | Returns 404 |
| **Response shape preserved** | — | ✅ updated record unchanged |

#### `DELETE /api/rebalance-targets/:id`

| | Before | After |
|---|---|---|
| **Auth** | None | `resolveActiveTenantId` + `checkTenantRole("analyst")` |
| **Ownership** | None | `getRebalanceTarget(id)` + `assertRecordBelongsToTenant` |
| **Viewer role** | Allowed | 403 |
| **Cross-tenant** | Would silently delete any target | Returns 404 |
| **Response shape preserved** | — | ✅ `{ success: true }` unchanged |

---

## 2. Storage/Helper Methods Added

| Method | Location | Purpose |
|---|---|---|
| `getRebalanceTarget(id: string)` | `server/storage.ts` — interface L196, implementation L1006 | Single-record fetch required for ownership check in update/delete routes |

No other storage methods were added or modified.

---

## 3. Security Checks

### confirm/import routes now stamp `tenant_id` on all new rows

| Table | Route | Stamped? |
|---|---|---|
| `portfolios` | `POST /api/snapshots/confirm` | ✅ |
| `portfolios` | `POST /api/snapshots/confirm-wealth-register` | ✅ |
| `portfolios` | `POST /api/mutual-funds/bulk-confirm` | ✅ |
| `portfolios` | `POST /api/cas/import` (DP + MF paths) | ✅ |
| `debt_funds` | `POST /api/cas/import` | ✅ |
| `fixed_income_holdings` | `POST /api/cas/import` | ✅ |
| `insurance_policies` | `POST /api/cas/import` | ✅ |

`snapshots` and `holdings` tables do not have a `tenant_id` column — they inherit tenant scope via their parent `portfolios.tenant_id`. Unchanged by design.

### Client-supplied `tenantId`/`tenant_id` is ignored

- `POST /api/snapshots/confirm`: `tenantId: _bodyTenantId` destructured and discarded  
- `POST /api/mutual-funds/bulk-confirm` and `POST /api/cas/import`: body destructuring skips tenantId; server-resolved value used exclusively  
- `PUT /api/goals/:id` and `PUT /api/rebalance-targets/:id`: `{ tenantId: _t, tenant_id: _t2, ...body }` strips both camelCase and snake_case variants before passing to storage

### Viewer cannot access confirm/import routes

All 4 confirm/import routes now require at minimum `analyst` role via `checkTenantRole(req, res, tenantId, "analyst")`. A viewer receives `403 Requires analyst role or higher`.

### Goals and rebalance-targets PUT/DELETE require auth, role, and ownership

All four routes now:
1. Resolve active tenant (401 if unauthenticated, 403 if no membership)
2. Check `analyst` minimum role (403 if viewer)
3. Fetch the record by ID
4. Call `assertRecordBelongsToTenant` — returns 404 if tenantId doesn't match (no data leakage)
5. Only then modify or delete

### Cross-tenant update/delete returns 404

`assertRecordBelongsToTenant` returns HTTP 404 (not 403) for cross-tenant records, preventing enumeration of whether a record exists in another tenant.

### App starts cleanly

Confirmed — no TypeScript compilation errors, no runtime errors. Server reached "fully initialized and ready" on restart.

---

## 4. Null `tenant_id` Risk Check After Phase 6B-5

All 4 confirm/import create paths now stamp `tenantId` server-side.  

**No route remains that creates tenant-owned rows without `tenant_id`** — subject to the following notes:

- `snapshots` and `holdings` tables have no `tenant_id` column — these are child records scoped via portfolio ownership. This is by design.
- The `companies` table (`POST /api/companies`) is a global reference table with an optional `tenant_id` — it remains unguarded by design (global reference data shared across all tenants). This was called out as a deliberate deferral in the audit.
- Catalysts, triggers, notes create routes write to tenant-owned tables but were categorised as lower-priority reference data in the audit. They are outside this phase's scope.

---

## 5. Confirmations

| Item | Status |
|---|---|
| RLS was not enabled | ✅ Confirmed |
| `tenant_id` remains nullable | ✅ Confirmed — no schema changes |
| `assertRecordBelongsToTenant` null passthrough unchanged | ✅ Confirmed — `record.tenantId === null` still passes |
| No UI changes made | ✅ Confirmed |
| No existing business data deleted or modified | ✅ Confirmed — audit-only reads, then targeted inserts on new records |

---

## 6. Remaining Blockers Before `tenant_id NOT NULL`

Phase 6B-5 eliminates all blockers identified in the Pre-RLS Readiness Audit for the `NOT NULL` migration. The remaining items are low-priority deferred work:

| Item | Risk | Recommendation |
|---|---|---|
| `catalysts`, `triggers` create routes — no `tenantId` stamp | Low (global reference annotations) | Phase 6B-6 or defer |
| `POST /api/companies` / `PATCH /api/companies/:id` — no auth | Low (global reference data) | Add auth, keep tenantId optional |
| `POST /api/audit-events` — no tenantId stamp | Low (ephemeral audit records) | Phase 6B-6 |

**The `tenant_id NOT NULL` migration can now proceed** for the four primary tenant tables — `portfolios`, `entities`, `watchlist`, `themes` — as all create paths for these tables stamp `tenantId`. The confirm/import paths that were the previous blockers are now fully fixed.

## 7. Remaining Blockers Before PostgreSQL RLS

Unchanged from the Pre-RLS Readiness Audit — Phase 6B-5 does not change the RLS readiness status. RLS remains a Phase 7 undertaking:

1. No DB session variable mechanism (`SET app.active_tenant_id`) exists
2. Background jobs lack tenant context
3. Global reference tables need policy design and exceptions
4. 28 RLS policies not yet written

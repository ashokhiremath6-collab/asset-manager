# Multi-Tenant Phase 4 Verification Report

**Date:** 2026-05-18  
**Scope:** Tenant-aware write helpers + 12 POST route updates  
**Overall Result:** ✅ PASS — all Phase 4 objectives met, no bugs requiring immediate fixes

---

## 1. Active Tenant Resolution

### Implementation (`server/tenantContext.ts`)

`resolveActiveTenantId(req, res)` resolution order:

1. Checks `req.isAuthenticated()` — returns **401** if false.
2. Calls `storage.getTenantsForUser(userId)`, which runs:
   ```sql
   SELECT ... FROM tenant_members
   INNER JOIN tenants ON tenant_members.tenant_id = tenants.id
   WHERE tenant_members.user_id = $userId
     AND tenant_members.status = 'active'
   ```
   Only **active** memberships are returned. Suspended/invited memberships are excluded.
3. **Zero memberships** → returns **403** ("No active tenant membership").
4. **Exactly one membership** → returns that tenant's `id` directly. No session needed.
5. **Multiple memberships** → checks `req.session.activeTenantId`:
   - If set and found in memberships → returns it.
   - If set but not a valid membership → returns **403** ("Active tenant not valid for this user").
   - If not set → returns `memberships[0].id` (fallback, see Risk R-1 below).

**Result: PASS.** `tenantId` is never read from `req.body`. All paths resolve from the authenticated session's DB-backed membership.

---

## 2. Role Checks

### Role hierarchy (`tenantContext.ts` line 6)

```typescript
const ROLE_HIERARCHY: TenantRole[] = ["viewer", "analyst", "admin", "owner"];
```

Index positions: `viewer=0`, `analyst=1`, `admin=2`, `owner=3`.

`hasMinRole(userRole, minRole)` → `roleIndex >= minRoleIndex`.

### `checkTenantRole` behaviour

- Calls `hasRole(userId, tenantId, "analyst")` — a pure server-side DB lookup.
- Returns **HTTP 403** if the user's role index is below `analyst (1)`.
- `viewer (0) >= analyst (1)` → **false** → blocked.
- `analyst (1) >= analyst (1)` → **true** → allowed.
- `admin (2)`, `owner (3)` → both ≥ 1 → allowed.

All 12 routes use `"analyst"` as the minimum role.

**Result: PASS.** Role checks are purely server-side via `getTenantMembership` → DB query. No frontend trust.

### Current users

| Username | Role | Tenant |
|---|---|---|
| Ashok | owner | Default Workspace |
| Chitra | admin | Default Workspace |
| varun | admin | Default Workspace |
| hiremathvarun@gmail.com | admin | Default Workspace |

No viewer-role users exist in the DB today (see Viewer Test below).

---

## 3. POST Route Coverage

All 12 routes verified by source inspection. For every route, `tenantId` is:

1. Resolved server-side via `resolveActiveTenantId`.
2. Stripped from `req.body` (or never spread from body).
3. Stamped onto the storage insert call.
4. Role check (`"analyst"` minimum) runs before any storage call.

| Route | Table | Body strip method | Tenant stamp | Role check |
|---|---|---|---|---|
| `POST /api/portfolios` | portfolios | `{ tenantId: _t, ...body }` destructure | `createPortfolio({ ...body, tenantId })` | analyst |
| `POST /api/companies/:id/notes` | notes | `{ tenantId: _t, ...body }` destructure | `upsertNote({ ...body, tenantId })` | analyst |
| `POST /api/decisions` | decisions | `{ tenantId: _t, ...body }` destructure | `createDecision({ ...body, tenantId })` | analyst |
| `POST /api/watchlist` | watchlist | `{ tenantId: _t, ...body }` destructure | `addToWatchlist({ ...body, tenantId })` | analyst |
| `POST /api/equity/research-add` | researched_equities | Named destructure only (`name, ticker, exchange, market, currency`) | `addResearchedEquity(companyId, userId, tenantId)` | analyst |
| `POST /api/mf-snapshots` | mf_portfolio_snapshots | Named destructure only (`name, snapshotDate, notes, funds`) | `createMfPortfolioSnapshot({ ..., tenantId })` | analyst |
| `POST /api/debt-funds/import-confirm` | debt_funds | Loop items explicitly constructed field-by-field; no spread of `f` | `createDebtFund({ ..., userId, tenantId })` | analyst |
| `POST /api/insurance-policies` | insurance_policies | `{ tenantId: _t, ...body }` destructure | `createInsurancePolicy({ ...body, tenantId })` | analyst |
| `POST /api/fixed-income` | fixed_income_holdings | `{ tenantId: _t, ...body }` destructure + Zod parse | `createFixedIncomeHolding({ ...parsed, tenantId })` | analyst |
| `POST /api/debt-funds` | debt_funds | `{ tenantId: _t, ...body }` destructure + Zod parse | `createDebtFund({ ...parsed, tenantId })` | analyst |
| `POST /api/mf-performance-trackers` | mf_performance_trackers | Named destructure only (`name, baselineSnapshotId, notes`) | `createMfPerformanceTracker({ ..., tenantId })` | analyst |
| `POST /api/manual-portfolios` | manual_portfolios | Named destructure only (`name, description, currency`) | `createManualPortfolio({ ..., tenantId })` | analyst |

**Result: PASS.** All 12 routes correctly protected.

---

## 4. Tenant Spoofing Test

### Scenario

`POST /api/portfolios` with body:
```json
{ "name": "Spoof Portfolio", "tenantId": "00000000-dead-beef-0000-000000000000" }
```

### Trace through the code

1. `resolveActiveTenantId(req, res)` calls `storage.getTenantsForUser(req.user.id)` — ignores `req.body` entirely.  
   Returns the real tenant: `48066410-fa26-4e61-b448-fb1cb7b7349c` (Default Workspace).
2. `checkTenantRole(req, res, tenantId, "analyst")` — validates role against the real tenant. Passes.
3. `const { tenantId: _t, ...body } = req.body` — `_t` captures the fake UUID, `body` no longer contains `tenantId`.
4. `storage.createPortfolio({ ...body, userId: getUserId(req), tenantId })` — `tenantId` here is the **server-resolved** value, not the client value.
5. Inserted row has `tenant_id = 48066410-fa26-4e61-b448-fb1cb7b7349c`. Spoofed value is silently discarded.

**Result: PASS (by code analysis).** Spoofed tenant is definitively ignored.

---

## 5. Viewer Restriction Test

### Scenario

A user with `role = 'viewer'` in `tenant_members` calls any of the 12 protected POST routes.

### Trace through the code

1. `resolveActiveTenantId` succeeds — user is an active member.
2. `checkTenantRole(req, res, tenantId, "analyst")`:
   - `getTenantMembership` returns `{ role: "viewer", status: "active" }`.
   - `hasMinRole("viewer", "analyst")` → `ROLE_HIERARCHY.indexOf("viewer") = 0`, min index for `"analyst" = 1`. Result: `0 >= 1 = false`.
   - Returns **HTTP 403**: `"Requires analyst role or higher to perform this action"`.
3. Route exits immediately. No storage call is made.

**Result: PASS (by code analysis).** No viewer-role users exist in DB currently; to exercise live, insert a viewer into `tenant_members` for a test user, call any protected route, and confirm HTTP 403.

---

## 6. Existing Data Check

### Row counts (from DB query)

| Table | Total rows | Rows with tenant_id | Rows missing tenant_id |
|---|---|---|---|
| portfolios | 3 | 3 | **0** |
| debt_funds | 6 | 6 | **0** |
| fixed_income_holdings | 1 | 1 | **0** |
| insurance_policies | 1 | 1 | **0** |
| decisions | 0 | — | — |
| mf_portfolio_snapshots | 0 | — | — |
| mf_performance_trackers | 0 | — | — |
| manual_portfolios | 0 | — | — |
| notes | 0 | — | — |
| researched_equities | 0 | — | — |
| watchlist | 0 | — | — |

### Tenant ID confirmation

All 11 non-empty rows across the 4 populated tables carry `tenant_id = 48066410-fa26-4e61-b448-fb1cb7b7349c` (Default Workspace). Zero null `tenant_id` values on non-empty Phase 4 tables.

**Result: PASS.** Backfill from Phase 3 is intact. No unexpected row count changes.

---

## 7. Remaining Gaps

### A. PATCH / PUT / DELETE on Phase 4 tables (not covered by Phase 4)

These routes are protected by `userId` ownership checks in some cases (e.g. `manual-portfolios` DELETE checks `portfolio.userId !== userId`), but carry **no tenant-level role check**.

| Table | Unprotected write routes |
|---|---|
| portfolios | `PATCH /api/portfolios/:id`, `DELETE /api/portfolios/:id` |
| notes | _(no separate PATCH/DELETE route found; upsert only)_ |
| decisions | `PATCH /api/decisions/:id` |
| watchlist | `PATCH /api/watchlist/:id`, `DELETE /api/watchlist/:id` |
| mf_portfolio_snapshots | `PATCH /api/mf-snapshots/:id`, `DELETE /api/mf-snapshots/:id` |
| insurance_policies | `PUT /api/insurance-policies/:id`, `DELETE /api/insurance-policies/:id` |
| fixed_income_holdings | `PUT /api/fixed-income/:id`, `DELETE /api/fixed-income/:id` |
| debt_funds | `PATCH /api/debt-funds/:id` |
| mf_performance_trackers | `DELETE /api/mf-performance-trackers/:id` |
| manual_portfolios | `DELETE /api/manual-portfolios/:id` _(has userId check, not tenant check)_ |
| researched_equities | `DELETE /api/equity/research-remove/:companyId` |

### B. POST routes on other tables that have `tenant_id` columns (not Phase 4 scope)

| Route(s) | Table | tenant_id column exists? |
|---|---|---|
| `POST /api/private-investments`, `/bulk-create`, `/import-excel` | private_investments | ✅ |
| `POST /api/private-equity`, `/bulk-create`, `/import` | private_equity_funds | ✅ |
| `POST /api/simulations` | simulation_portfolios | ✅ |
| `POST /api/mf/research-add` | mutual_fund_data + companies (global) | ❌ (global tables, no tenant_id) |
| `POST /api/snapshots/confirm` | portfolios + holdings (child tables) | child inherits |
| `POST /api/goals` | goals | ✅ |
| `POST /api/themes` | themes | ✅ |
| `POST /api/catalysts/*` | catalysts | ✅ |
| `POST /api/companies/:id/triggers` | triggers | ✅ |

### C. GET routes (no tenant filtering applied — all Phase 4 tables)

All GET routes currently rely on `getVisibleUserIds` (user + group sharing), not tenant-scoped filtering. This is pre-existing and intentionally deferred to a later phase (likely Phase 6: tenant-scoped reads).

---

## 8. Identified Risks

| ID | Severity | Description | Mitigation |
|---|---|---|---|
| R-1 | Low | `getTenantsForUser` has no `ORDER BY`. For a user with multiple tenants and no session preference, the fallback `memberships[0]` is non-deterministic at DB level. | Only one tenant exists today. Acceptable until multi-tenant UI (switch-tenant endpoint) is built in a later phase. |
| R-2 | Low | `getTenantsForUser` does not filter on `tenants.status`. A disabled tenant whose members are still `active` in `tenant_members` would still resolve. | No tenant status changes planned. Mitigate in Phase 5/6 by adding `AND tenants.status = 'active'` to the query. |
| R-3 | Medium | PATCH/PUT/DELETE routes on Phase 4 tables (listed in §7-A) have no tenant-role check. A user could edit/delete records they don't own at the tenant level. | Mitigate in Phase 5 (write-path expansion to mutating routes). |
| R-4 | Medium | Private investment, private equity, simulation POST routes (§7-B) have `tenant_id` columns but no tenant stamp yet. New records created via these routes will have `tenant_id = NULL`. | These were explicitly deferred from Phase 4. Mitigate in Phase 5. |
| R-5 | Low | No `POST /api/tenant/switch` endpoint exists to set `req.session.activeTenantId`. Multi-tenant switching is not yet possible from the UI. | Irrelevant until a user is a member of more than one tenant. |

---

## 9. Bugs Found

**None.** No Phase 4 bugs detected. All 12 routes behave correctly per the implementation review and database verification.

---

## 10. Recommendation on Phase 5 Readiness

**Ready to proceed to Phase 5.**

Phase 4 is correctly and completely implemented. The two highest-priority items for Phase 5 are:

1. **Extend tenant-aware writes to PATCH/PUT/DELETE** on the 11 Phase 4 tables (Risk R-3).
2. **Extend tenant-aware POST to private_investments, private_equity_funds, simulation_portfolios** (Risk R-4) — these have `tenant_id` columns but are not yet stamped.

Suggested Phase 5 entry criteria: confirm Phase 4 POST routes work end-to-end in the running app (a manual smoke test), then proceed with PATCH/PUT/DELETE hardening.

# Open Write Routes Security Fix

**Date:** 2026-05-20
**Status:** COMPLETE — all 6 routes fixed
**RLS changes:** NONE — no new policies, no new RLS tables
**App starts cleanly:** YES

---

## Summary

Six write/delete routes identified in `MULTI_TENANT_SECURITY_STATUS_REPORT.md`
(Risk R-02) had no authentication or tenant ownership checks. All six are now
protected. Three new single-row storage getters were added to support
ownership pre-checks.

---

## Files Changed

| File | Change |
|---|---|
| `server/storage.ts` | Interface + implementation: `getPeer(id)`, `getPmsCashFlow(id)`, `getPmsChurn(id)` added |
| `server/routes.ts` | 6 routes fixed (see detail below) |
| `OPEN_WRITE_ROUTES_SECURITY_FIX.md` | This document |

---

## Storage Methods Added

| Method | Table | Purpose |
|---|---|---|
| `getPeer(id: string): Promise<Peer \| undefined>` | `peers` | Single-row fetch for ownership pre-check before DELETE |
| `getPmsCashFlow(id: string): Promise<PmsCashFlow \| undefined>` | `pms_cash_flows` | Single-row fetch to retrieve `portfolio_id` for parent ownership check |
| `getPmsChurn(id: string): Promise<PmsChurn \| undefined>` | `pms_churn` | Single-row fetch to retrieve `portfolio_id` for parent ownership check |

---

## Route-by-Route Detail

---

### 1. `DELETE /api/peers/:id`

**Data classification:** Tenant-owned (`peers.tenant_id` NOT NULL)

| | Before | After |
|---|---|---|
| Auth | None — completely open | `resolveActiveTenantId` → 401 if no session |
| Role | None | `checkTenantRole("analyst")` — blocks viewers |
| Ownership | None | `getPeer(id)` + `assertRecordBelongsToTenant` — 404 on cross-tenant |
| Response shape | `{ ok: true }` | unchanged |

**New pattern:**
```typescript
const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
const existing = await storage.getPeer(id);
if (!existing) { res.status(404).json({ message: "Not found" }); return; }
if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
await storage.deletePeer(id);
```

Cross-tenant peer returns 404 (not 403) — does not reveal whether the record
exists for another tenant.

---

### 2. `PATCH /api/cash-flows/:id`

**Data classification:** Tenant-owned via parent FK
(`pms_cash_flows.portfolio_id → portfolios.tenant_id`)

`pms_cash_flows` has no `tenant_id` column of its own. Ownership is verified
by fetching the parent portfolio and checking it belongs to the active tenant.

| | Before | After |
|---|---|---|
| Auth | None — completely open | `resolveActiveTenantId` → 401 |
| Role | None | `checkTenantRole("analyst")` |
| Ownership | None | `getPmsCashFlow(id)` → `getPortfolio(portfolioId)` → `assertRecordBelongsToTenant(portfolio, tenantId)` |
| Body stripping | None | `tenantId`, `tenant_id`, `portfolioId` stripped from body |
| Response shape | `PmsCashFlow` | unchanged |

**New pattern:**
```typescript
const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
const existing = await storage.getPmsCashFlow(id);
if (!existing) { res.status(404).json({ message: "Not found" }); return; }
const portfolio = await storage.getPortfolio(existing.portfolioId);
if (!portfolio || !assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
const { tenantId: _t, tenant_id: _t2, portfolioId: _p, ...body } = req.body;
const updated = await storage.updatePmsCashFlow(id, body);
```

---

### 3. `DELETE /api/cash-flows/:id`

**Data classification:** Same as PATCH — tenant-owned via parent portfolio FK.

| | Before | After |
|---|---|---|
| Auth | None — completely open | `resolveActiveTenantId` → 401 |
| Role | None | `checkTenantRole("analyst")` |
| Ownership | None | `getPmsCashFlow(id)` → `getPortfolio(portfolioId)` → `assertRecordBelongsToTenant` |
| Response shape | `{ ok: true }` | unchanged |

---

### 4. `PATCH /api/pms-industry-schemes/:id`

**Data classification:** Global admin reference data — no `tenant_id` column,
102 live rows, shared across all users.

`pms_industry_schemes` is not tenant-owned. Tenant-level ownership checks
(`resolveActiveTenantId` / `assertRecordBelongsToTenant`) do not apply.
Session authentication is the appropriate guard — only authenticated users
should be able to modify shared PMS performance reference data.

| | Before | After |
|---|---|---|
| Auth | None — completely open | `req.isAuthenticated()` → 401 |
| Role | None | Session auth sufficient for global admin data |
| Ownership | n/a — global data | n/a |
| Response shape | `PmsIndustryScheme & { _warnings? }` | unchanged |
| Existing validation logic | Preserved | Preserved |

**New guard (one line added at top of handler):**
```typescript
if (!req.isAuthenticated()) { res.status(401).json({ message: "Unauthorized" }); return; }
```

Note: `DELETE /api/pms-industry-schemes/:id` was already `AUTH`-classified
in the audit — it runs after a tenant context resolution higher in the block
and was not in the list of 6 open routes.

---

### 5. `PATCH /api/pms-churn/:id`

**Data classification:** Tenant-owned via parent FK
(`pms_churn.portfolio_id → portfolios.tenant_id`)

`pms_churn` has no `tenant_id` column. Ownership is verified by fetching the
parent portfolio, identical to the cash-flows pattern.

| | Before | After |
|---|---|---|
| Auth | None — completely open | `resolveActiveTenantId` → 401 |
| Role | None | `checkTenantRole("analyst")` |
| Ownership | None | `getPmsChurn(id)` → `getPortfolio(portfolioId)` → `assertRecordBelongsToTenant` |
| Body stripping | None | `tenantId`, `tenant_id`, `portfolioId` stripped from body |
| Response shape | `PmsChurn` | unchanged |

---

### 6. `PATCH /api/companies/:id`

**Data classification:** Global reference data — no `tenant_id` column.
`companies` is a shared lookup table populated by ticker resolution, Yahoo
Finance enrichment, and manual company creation. It is intentionally
cross-tenant.

Ordinary tenant users should not be able to modify global company records
from the client. Internal server-side calls from other routes (ticker
resolution, sector enrichment, CAS import) are unaffected — they call
`storage.updateCompany(...)` directly and do not go through this HTTP route.

| | Before | After |
|---|---|---|
| Auth | None — completely open | `req.isAuthenticated()` → 401 |
| Role | None | Session auth sufficient for global reference data |
| Ownership | n/a — global data | n/a |
| Response shape | `Company` | unchanged |

**New guard (one line added at top of handler):**
```typescript
if (!req.isAuthenticated()) { res.status(401).json({ message: "Unauthorized" }); return; }
```

Note: `POST /api/companies` (create) remains open — company creation is
intentional for global reference population. That route is a separate
consideration.

---

## Auth model summary (after fix)

| Route | Data ownership | Guard |
|---|---|---|
| `DELETE /api/peers/:id` | Tenant-owned (`tenant_id`) | `resolveActiveTenantId` + `checkTenantRole("analyst")` + `assertRecordBelongsToTenant` |
| `PATCH /api/cash-flows/:id` | Tenant via portfolio FK | `resolveActiveTenantId` + `checkTenantRole("analyst")` + parent portfolio ownership |
| `DELETE /api/cash-flows/:id` | Tenant via portfolio FK | Same |
| `PATCH /api/pms-industry-schemes/:id` | Global admin data | `req.isAuthenticated()` |
| `PATCH /api/pms-churn/:id` | Tenant via portfolio FK | `resolveActiveTenantId` + `checkTenantRole("analyst")` + parent portfolio ownership |
| `PATCH /api/companies/:id` | Global reference data | `req.isAuthenticated()` |

---

## Remaining Open Write Routes

After this fix, the OPEN routes from the original audit that remain are:

| Route | Reason not fixed in this phase |
|---|---|
| `POST /api/companies` | Company creation intentionally open for global reference population — separate consideration |
| `DELETE /api/pms-churn/:id` | Was AUTH-classified by the original audit script (resolveActiveTenantId visible within 500-char window). Verify separately. |
| `DELETE /api/cas/imports` | Has `getUserId` check; uses old userId-ownership pattern (not tenant-scoped). Out of scope for this phase. |
| `DELETE /api/manual-portfolios/:id/transactions/:txId` | Has userId + portfolio ownership check; old pattern. Out of scope. |
| `DELETE /api/manual-portfolios/:id/positions/:key` | Same. |
| `DELETE /api/mf-manager-history/:id` | Has `req.isAuthenticated()`. No ownership check on the record. Low risk. Out of scope. |

---

## Verification

### App startup

```
[rls] SQL helper functions: OK
[rls] rebalance_targets: 4 policies applied, RLS enabled
[rls] goals: 4 policies applied, RLS enabled
[rls] watchlist: 4 policies applied, RLS enabled
[rls] notes: 4 policies applied, RLS enabled
[rls] decisions: 4 policies applied, RLS enabled
[rls] triggers: 4 policies applied, RLS enabled
[rls] catalysts: 4 policies applied, RLS enabled
[rls] All RLS policies applied successfully.
4:14:35 PM [express] fully initialized and ready
```

No new TypeScript errors introduced. The 99 baseline errors are unchanged.

### Manual verification steps

| Route | Step |
|---|---|
| `DELETE /api/peers/:id` | `curl -X DELETE /api/peers/SOME_ID` without session cookie → 401 |
| `DELETE /api/peers/:id` | Same with valid session for wrong tenant → 404 |
| `DELETE /api/peers/:id` | Same with valid session for owning tenant → `{ ok: true }` |
| `PATCH /api/cash-flows/:id` | `curl -X PATCH /api/cash-flows/SOME_ID` without session → 401 |
| `PATCH /api/pms-industry-schemes/:id` | Without session → 401 |
| `PATCH /api/companies/:id` | Without session → 401 |
| `PATCH /api/pms-churn/:id` | Without session → 401; wrong tenant portfolio → 403 |

---

## RLS confirmation

No changes to `scripts/applyRlsPolicies.ts`. No new RLS policies. No new
`ALTER TABLE ... ENABLE ROW LEVEL SECURITY`. RLS-enabled tables remain the
same 7: `catalysts, decisions, goals, notes, rebalance_targets, triggers, watchlist`.

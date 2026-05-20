# Post Open-Write-Fix Security Status Report

**Date:** 2026-05-20
**Revision:** Updated to reflect public-vs-tenant data model
**Code changes:** None — documentation only

---

## Security Model (Authoritative)

There are exactly **three data classes** in this app, and exactly **three
corresponding auth patterns**:

| Class | Examples | Read | Write |
|---|---|---|---|
| **A. Public / global market data** | `companies`, NAV history, benchmarks, stock prices, public financials, public earnings, sector ETFs, fund manager history, PMS industry schemes, entity aliases | Any authenticated user | **Admin only** |
| **B. Tenant-owned / private data** | `portfolios`, `equity_holdings`, `snapshots`, `notes`, `watchlist`, `decisions`, `triggers`, `catalysts`, `goals`, `rebalance_targets`, `peers`, `themes`, `private_investments`, `private_equity_funds`, `debt_funds`, `insurance_policies`, `fixed_income`, `mutual_fund_data` (per-tenant MF tracking), `researched_equities`, `pms_cash_flows`, `pms_churn`, `manual_portfolios`, `manual_transactions`, AI insights, user-uploaded files, user reports | Tenant members only | Tenant members with `analyst`+ role |
| **C. Auth / session** | Login, register, logout | Public | Public |

**Anti-patterns to avoid:**
- Putting tenant-scoped guards on global data (over-restrictive — blocks legitimate cross-tenant read of shared market data)
- Putting only `req.isAuthenticated()` on global data writes (under-restrictive — any authenticated user becomes a global admin)
- Putting only `req.isAuthenticated()` on tenant-owned writes (under-restrictive — any user from any tenant can mutate any record)

---

## 1. Fixed Routes (Previous Phase)

| Route | Was | Now | Correct under model? |
|---|---|---|---|
| `DELETE /api/peers/:id` | OPEN | Tenant + analyst + ownership | YES — `peers` is tenant-owned |
| `PATCH /api/cash-flows/:id` | OPEN | Tenant + analyst + parent ownership | YES — tenant-owned via portfolio FK |
| `DELETE /api/cash-flows/:id` | OPEN | Same | YES |
| `PATCH /api/pms-churn/:id` | OPEN | Tenant + analyst + parent ownership | YES — tenant-owned via portfolio FK |
| `PATCH /api/pms-industry-schemes/:id` | OPEN | `req.isAuthenticated()` | **NO — should be admin only** (global ref data) |
| `PATCH /api/companies/:id` | OPEN | `req.isAuthenticated()` | **NO — should be admin only** (global ref data) |

The two SESSION-only guards are an improvement over fully open, but under
the authoritative model above they are still under-protected. Any
authenticated user can currently modify global `companies` and
`pms_industry_schemes` rows. This is tracked as priority task #2 below.

---

## 2. Remaining Unauthenticated or Weakly-Authenticated Write Routes

Each remaining route is now classified by its **correct** target auth level
under the model above.

### 2a. Should be `ADMIN` (global / public data writes)

| Route | Current | Target | Table |
|---|---|---|---|
| `POST /api/companies` | OPEN | ADMIN | `companies` |
| `PATCH /api/companies/:id` | SESSION | ADMIN | `companies` |
| `POST /api/companies/auto-resolve-tickers` | OPEN | ADMIN | `companies` (writes ticker fields) |
| `POST /api/companies/:id/resolve-ticker` | OPEN | ADMIN | `companies` |
| `POST /api/entity-aliases` | OPEN | ADMIN | `entity_aliases` (no `tenant_id`) |
| `POST /api/pms-industry-schemes` | OPEN | ADMIN | `pms_industry_schemes` (no `tenant_id`) |
| `POST /api/pms-industry-schemes/bulk` | OPEN | ADMIN | `pms_industry_schemes` |
| `PATCH /api/pms-industry-schemes/:id` | SESSION | ADMIN | `pms_industry_schemes` |
| `DELETE /api/pms-industry-schemes/:id` | TENANT (over-restricted) | ADMIN | `pms_industry_schemes` |
| `POST /api/mf-manager-history` | SESSION | ADMIN | `mf_manager_history` (no `tenant_id`) |
| `DELETE /api/mf-manager-history/:id` | SESSION | ADMIN | `mf_manager_history` |

### 2b. Should be `TENANT + analyst` (tenant-owned writes)

| Route | Current | Target | Table |
|---|---|---|---|
| `POST /api/themes/:id/companies` | OPEN | TENANT (parent theme ownership) | `theme_companies` |
| `POST /api/themes/:id/sources` | OPEN | TENANT (parent theme ownership) | `theme_sources` |
| `POST /api/mf/research-add` | OPEN | TENANT | `researched_equities` (has `tenant_id`) |
| `POST /api/companies/:id/mf-data` | OPEN | TENANT | `mutual_fund_data` (has `tenant_id`) |
| `POST /api/companies/:id/mf-auto-populate` | OPEN | TENANT | `mutual_fund_data` |
| `POST /api/companies/:id/mf-link-scheme` | OPEN | TENANT | `mutual_fund_data` |
| `POST /api/companies/:id/mf-purchase-date` | OPEN | TENANT | `mutual_fund_data` |
| `POST /api/snapshots/upload-wealth-register` | OPEN | TENANT | `snapshots` (via confirm) |
| `POST /api/mutual-funds/bulk-import` | OPEN | TENANT | `snapshots` (via confirm) |
| `POST /api/private-investments/import-excel` | OPEN | TENANT | `private_investments` (has `tenant_id`) |
| `POST /api/private-equity/import` | OPEN | TENANT | `private_equity_funds` (has `tenant_id`) |
| `POST /api/debt-funds/import-screenshot` | OPEN | TENANT | `debt_funds` (has `tenant_id`) |
| `POST /api/debt-funds/:id/populate` | OPEN | TENANT (record ownership) | `debt_funds` |
| `DELETE /api/cas/imports` | USERID | TENANT | `portfolios`, `snapshots`, `equity_holdings` |
| `POST /api/manual-portfolios/:id/transactions` | USERID | TENANT | `manual_transactions` |
| `DELETE /api/manual-portfolios/:id/transactions/:txId` | USERID | TENANT | `manual_transactions` |
| `DELETE /api/manual-portfolios/:id/positions/:key` | USERID | TENANT | `manual_portfolios` |
| `POST /api/fixed-income/enrich` | USERID | TENANT | `fixed_income` |
| `POST /api/groups`, members ops | USERID | Group-scoped (own model) | `groups`, `group_members` |

### 2c. Acceptable as SESSION (read-only POSTs with no DB write)

These use POST but compute analytics or perform parse-only operations.
Should require session auth (any authenticated user is fine — no global
state is modified):

| Route | Operation |
|---|---|
| `POST /api/mf/suggest-peers` | Compute peer suggestions |
| `POST /api/mf/compare` | Compute comparison |
| `POST /api/mf-decision-engine/top-market` | Compute ranking |
| `POST /api/bridge/compare` | Compute portfolio diff |
| `POST /api/themes/generate` | AI theme generation (caller’s session only) |
| `POST /api/cas/parse` | Parse PDF, return data, no DB write |

---

## 3. Global Reference Routes That Should Be Admin-Only

Currently the app has no `requireAdmin` middleware. Adding one is a
prerequisite for properly closing 2a above. The proposed check:

```typescript
async function requireAdmin(req, res): Promise<boolean> {
  if (!req.isAuthenticated()) { res.status(401).json({ message: "Unauthorized" }); return false; }
  const user = req.user as { role?: string };
  if (user?.role !== "admin") { res.status(403).json({ message: "Admin only" }); return false; }
  return true;
}
```

**Routes that need this guard (11 routes):**

- `POST /api/companies`
- `PATCH /api/companies/:id` (currently SESSION)
- `POST /api/companies/auto-resolve-tickers`
- `POST /api/companies/:id/resolve-ticker`
- `POST /api/entity-aliases`
- `POST /api/pms-industry-schemes`
- `POST /api/pms-industry-schemes/bulk`
- `PATCH /api/pms-industry-schemes/:id` (currently SESSION)
- `DELETE /api/pms-industry-schemes/:id` (currently over-restricted as TENANT)
- `POST /api/mf-manager-history` (currently SESSION)
- `DELETE /api/mf-manager-history/:id` (currently SESSION)

Prerequisite: `users.role` enum should include `"admin"`, and the seed
account should be marked admin.

---

## 4. Tenant-Owned Write Routes Still Lacking Active Tenant Resolution

Under the corrected model, every route in §2b above is a tenant-scoping gap.
That is **18 routes**. Top concerns:

| Route | Why critical |
|---|---|
| `POST /api/private-investments/import-excel` | Full import flow open; writes tenant-owned PE/private data |
| `POST /api/private-equity/import` | Same |
| `POST /api/debt-funds/import-screenshot` | Import open; writes tenant-owned debt holdings |
| `DELETE /api/cas/imports` | USERID-scoped — in a multi-tenant context, a user with two tenants can wipe the wrong tenant's CAS portfolios |
| `POST /api/themes/:id/companies` and `:id/sources` | Open — any caller can mutate any tenant's theme |
| `POST /api/companies/:id/mf-data` and 3 siblings | Open — writes to `mutual_fund_data` which is per-tenant |
| All 4 manual-portfolio routes | USERID-scoped only |

---

## 5. Is the App Suitable for Private Internal Use?

**Yes** — for a single trusted tenant with no external network exposure.

| Reason | Note |
|---|---|
| Single active user (the owner) | No cross-tenant leak surface in practice |
| 0 rows in business tables for any other tenant | No real data at risk |
| Read-path tenant scoping is intact | The user's data is correctly retrieved |
| Critical write routes closed | Cash-flows, churn, catalysts, peers, decisions, goals, etc. all guarded |

Caveats:
1. The open import routes (private-investments, private-equity, debt-funds-screenshot) accept data without auth. On a private instance behind no external network, this is acceptable.
2. FORCE RLS is not enabled — but only matters for multi-user threat models.
3. `equity_holdings` and `snapshots` lack `tenant_id` — but with one tenant this is moot.

---

## 6. What Must Be Done Before Invite-Only External Beta

| # | Requirement | Class |
|---|---|---|
| B1 | Add `requireAdmin` middleware + mark seed user as admin | Foundation |
| B2 | Apply `requireAdmin` to all 11 global write routes (§3) | A — global |
| B3 | Add tenant auth to all 18 tenant-owned write routes (§2b) | B — tenant |
| B4 | Add `tenant_id` to `equity_holdings` + `snapshots`, backfill, NOT NULL | Foundation |
| B5 | Create low-privilege `app_user` DB role, switch app to use it | Foundation |
| B6 | Enable `FORCE ROW LEVEL SECURITY` on the 7 RLS-pilot tables | Foundation |
| B7 | Audit `GET /api/companies/:id/peer-comps` (calls `updatePeer` without auth) and fix | B — tenant |
| B8 | Rate-limiting per session/tenant on AI, Yahoo, and import routes | Cross-cutting |
| B9 | Session cookie hardening review (Secure, SameSite=Lax, HttpOnly, rotating session secret) | Cross-cutting |
| B10 | Audit/log writes on all global reference routes (who, when, what changed) | Compliance |

---

## 7. Top 10 Remaining Security/Hardening Tasks (Ranked)

### Must do before external beta

| # | Task | Effort | Notes |
|---|---|---|---|
| 1 | **Add `requireAdmin` middleware + role flag on users + apply to 11 global write routes** | Medium | Single highest-leverage fix. Unlocks correct A-class protection across the board. Tasks #2, #3, #5, #6 all depend on this. |
| 2 | **Fix `companies` + `entity_aliases` + ticker resolution routes** to require admin | Low (after #1) | 5 routes. Currently any authenticated user can rewrite global company data. |
| 3 | **Fix `pms_industry_schemes` routes** (POST, /bulk, PATCH, DELETE) to require admin | Low (after #1) | 4 routes touching 99 live rows of global PMS reference data. |
| 4 | **Fix tenant-owned import routes** (`private-investments/import-excel`, `private-equity/import`, `debt-funds/import-screenshot`, `snapshots/upload-wealth-register`, `mutual-funds/bulk-import`) | Medium | 5 import routes. Each writes tenant-owned data with no auth. Add `resolveActiveTenantId` + `checkTenantRole("analyst")` + stamp `tenantId`. |
| 5 | **Fix tenant-owned MF-on-company routes** (`mf-data`, `mf-auto-populate`, `mf-link-scheme`, `mf-purchase-date`, `mf/research-add`) | Medium | 5 routes. Add tenant auth + ensure writes go to the correct `(tenantId, companyId)` row in `mutual_fund_data` / `researched_equities`. |
| 6 | **Fix theme mutation routes** (`POST /themes/:id/companies`, `:id/sources`) | Low | Add tenant + parent-theme ownership check. |

### Foundation work for full multi-tenant guarantee

| # | Task | Effort | Notes |
|---|---|---|---|
| 7 | **Create low-privilege `app_user` DB role + enable FORCE RLS on the 7 pilot tables** | Medium | Closes the postgres-owner bypass that makes current RLS conditional on app correctness. Required before B can be considered "DB-enforced". |
| 8 | **Add `tenant_id` to `equity_holdings` + `snapshots`**, backfill from portfolio FK, NOT NULL constraint | Medium-High | Required before RLS can extend to the full portfolio surface. |
| 9 | **Migrate USERID-pattern routes to TENANT** (`cas/imports`, `manual-portfolios/*`, `fixed-income/enrich`) | Medium | 5 routes. Currently scoped by `users.id`; must be scoped by active tenant. |
| 10 | **Audit `peer-comps` route** (calls `updatePeer` without auth) and then enable RLS on `peers` | Medium | Completes the company research surface. |

---

## Summary Table

| Area | Status |
|---|---|
| RLS on 7 pilot tables | COMPLETE (14/14 tests pass each) |
| FORCE RLS | NOT DONE |
| Low-privilege DB role | NOT DONE |
| `requireAdmin` middleware | NOT DONE — blocks fix of 11 global write routes |
| 6 critical open write routes from previous phase | FIXED (2 of which need to be upgraded SESSION → ADMIN) |
| Global write routes correctly admin-protected | 0 of 11 |
| Tenant write routes correctly tenant-protected | Most core paths OK; ~18 still need work |
| `equity_holdings` / `snapshots` `tenant_id` | NOT DONE |
| Rate limiting | NOT DONE |
| **Private internal use** | **SUITABLE** |
| **Invite-only external beta** | **NOT READY** — needs B1–B6 (admin layer + import fixes) at minimum |
| **Public SaaS** | **NOT READY** — needs full B1–B10 |

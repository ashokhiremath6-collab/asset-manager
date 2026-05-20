# Post Open-Write-Fix Security Status Report

**Date:** 2026-05-20
**After:** Open write route fixes (R-02 partial close)
**Code changes:** None — documentation only

---

## Executive Summary

The six critical open write routes identified in the consolidated security
report have been closed. The app is now suitable for **private internal use
with a single trusted tenant**. It is **not yet ready for invite-only external
beta** — a second tier of unprotected write routes remains, FORCE RLS is
not enabled, and core financial data tables (`equity_holdings`, `snapshots`)
still lack `tenant_id`.

---

## 1. Fixed Routes (This Phase)

| Route | Was | Now | Data type |
|---|---|---|---|
| `DELETE /api/peers/:id` | OPEN | TENANT + role + ownership | Tenant-owned |
| `PATCH /api/cash-flows/:id` | OPEN | TENANT + role + parent portfolio check | Tenant via FK |
| `DELETE /api/cash-flows/:id` | OPEN | TENANT + role + parent portfolio check | Tenant via FK |
| `PATCH /api/pms-industry-schemes/:id` | OPEN | SESSION auth | Global admin ref |
| `PATCH /api/pms-churn/:id` | OPEN | TENANT + role + parent portfolio check | Tenant via FK |
| `PATCH /api/companies/:id` | OPEN | SESSION auth | Global ref |

**Auth levels used:**
- **TENANT** = `resolveActiveTenantId` + `checkTenantRole("analyst")` + record ownership pre-check
- **SESSION** = `req.isAuthenticated()` (global/admin reference data with no `tenant_id`)

---

## 2. Remaining Unauthenticated or Weakly-Authenticated Write Routes

The routes below were **not** in scope for the previous fix phase and remain open.

### 2a. OPEN — no authentication at all

These are POST routes that write to the database with no session, no tenant,
and no role check.

| Line | Route | Concern |
|---|---|---|
| 802 | `POST /api/entity-aliases` | Creates entity aliases — no auth |
| 2051 | `POST /api/companies` | Creates global company records — no auth |
| 2332 | `POST /api/themes/:id/companies` | Adds companies to a **tenant-owned** theme — no auth |
| 2337 | `POST /api/themes/:id/sources` | Adds sources to a **tenant-owned** theme — no auth |
| 3676 | `POST /api/mf/research-add` | Writes to `researched_equities` — no auth |
| 4035 | `POST /api/companies/:id/mf-data` | Writes MF data linked to global company — no auth |
| 4131 | `POST /api/companies/:id/mf-auto-populate` | Populates MF fields on global company — no auth |
| 4351 | `POST /api/companies/:id/mf-link-scheme` | Links MF scheme to company — no auth |
| 4379 | `POST /api/companies/:id/mf-purchase-date` | Writes purchase date — no auth |
| 6043 | `POST /api/pms-industry-schemes` | **Creates global admin reference data — no auth** |
| 6651 | `POST /api/pms-industry-schemes/bulk` | **Bulk-creates global admin ref data — no auth** |
| 7001 | `POST /api/debt-funds/import-screenshot` | Processes import — no auth |
| 7409 | `POST /api/debt-funds/:id/populate` | Populates debt fund data — no auth |

**Expected OPEN (read-only operations using POST by convention):**

These use POST but do not write persistent state (or only write cache/analytics
that are idempotent). Lower priority to fix, but should still require auth:

| Route | Reason acceptable for now |
|---|---|
| `POST /api/companies/auto-resolve-tickers` | Ticker resolution + company cache update |
| `POST /api/companies/:id/resolve-ticker` | Same |
| `POST /api/mf/suggest-peers` | Search/suggest only |
| `POST /api/mf/compare` | Analytics computation |
| `POST /api/mf-decision-engine/top-market` | Analytics computation |
| `POST /api/bridge/compare` | Read-only portfolio diff |
| `POST /api/themes/generate` | AI theme generation (may cache to `themes`) |
| `POST /api/cas/parse` | PDF parse — no DB write in parse step |

**Import routes without auth:**

These process file uploads and write to tenant-owned tables, but the upload
step precedes a `confirm` step that does have tenant auth. Still, the upload
parsing route is open:

| Route | Pattern |
|---|---|
| `POST /api/snapshots/upload-wealth-register` | OPEN upload → TENANT confirm |
| `POST /api/mutual-funds/bulk-import` | OPEN upload → TENANT confirm |
| `POST /api/private-investments/import-excel` | OPEN (entire flow) |
| `POST /api/private-equity/import` | OPEN (entire flow) |

---

### 2b. SESSION — authenticated but no tenant scope

| Route | Issue |
|---|---|
| `POST /api/mf-manager-history` | Auth via session only — no tenant, no ownership |
| `DELETE /api/mf-manager-history/:id` | Auth via session only — no ownership check on the record |
| `PATCH /api/companies/:id` | Fixed this phase — SESSION only; no role check (see §3) |
| `PATCH /api/pms-industry-schemes/:id` | Fixed this phase — SESSION only; no role check (see §3) |

---

### 2c. USERID — old userId-ownership pattern (not tenant-scoped)

These routes check `getUserId(req)` and verify ownership via `userId` field
on the record. This predates the tenant model — it prevents users from
touching each other's data but does not enforce active-tenant isolation.

| Route | Pattern |
|---|---|
| `POST /api/groups` | `getUserId` only |
| `POST /api/groups/:id/members` | Group membership check |
| `DELETE /api/groups/:id/members/:userId` | Group admin check |
| `DELETE /api/groups/:id` | Group admin check |
| `POST /api/fixed-income/enrich` | `getUserId` only |
| `DELETE /api/cas/imports` | `getUserId` — deletes all CAS portfolios for user, not tenant-scoped |
| `POST /api/manual-portfolios/:id/transactions` | `portfolio.userId` ownership check |
| `DELETE /api/manual-portfolios/:id/transactions/:txId` | Same |
| `DELETE /api/manual-portfolios/:id/positions/:key` | Same |

---

## 3. Global Reference Routes That Should Be Admin-Only

The following global reference routes currently have no auth or only
session-level auth. They modify shared data that affects all tenants. They
should require at minimum an **owner** or **admin** role check, and ideally
a dedicated `requireAdmin` guard:

| Route | Current guard | Should be |
|---|---|---|
| `POST /api/pms-industry-schemes` | None (OPEN) | Owner/admin or `requireAdmin` |
| `POST /api/pms-industry-schemes/bulk` | None (OPEN) | Owner/admin or `requireAdmin` |
| `PATCH /api/pms-industry-schemes/:id` | SESSION only | Owner/admin |
| `DELETE /api/pms-industry-schemes/:id` | TENANT (over-resolved; no `tenant_id`) | `requireAdmin` |
| `PATCH /api/companies/:id` | SESSION only | Owner/admin |
| `POST /api/companies` | None (OPEN) | At minimum SESSION; ideally owner/admin |
| `POST /api/entity-aliases` | None (OPEN) | SESSION or TENANT |
| `POST /api/mf-manager-history` | SESSION only | Owner/admin |
| `DELETE /api/mf-manager-history/:id` | SESSION only | Owner/admin + ownership check |

---

## 4. Tenant-Owned Write Routes Still Lacking Active Tenant Resolution

The following routes write to tenant-owned tables (tables with a `tenant_id`
column, or linked to tenant-owned parent records) but have no
`resolveActiveTenantId` call:

| Route | Tenant-owned table | Gap |
|---|---|---|
| `POST /api/themes/:id/companies` | `theme_companies` (via `themes.tenant_id`) | No auth, no tenant — any caller can add companies to any theme |
| `POST /api/themes/:id/sources` | `theme_sources` (via `themes.tenant_id`) | Same |
| `POST /api/mf/research-add` | `researched_equities` (has `tenant_id`) | No auth, no tenant context |
| `POST /api/companies/:id/mf-data` | `mutual_fund_data` (has `tenant_id`) | No auth — writes tenant field |
| `POST /api/companies/:id/mf-link-scheme` | `mutual_fund_data` | No auth |
| `POST /api/companies/:id/mf-purchase-date` | `mutual_fund_data` | No auth |
| `POST /api/private-investments/import-excel` | `private_investments` (has `tenant_id`) | No auth on full import flow |
| `POST /api/private-equity/import` | `private_equity_funds` (has `tenant_id`) | No auth on full import flow |
| `DELETE /api/cas/imports` | `portfolios`, `snapshots`, `equity_holdings` | No tenant scope — deletes by `userId` only |
| `POST /api/manual-portfolios/:id/transactions` | `manual_transactions` | `userId` ownership only, not tenant-scoped |
| `DELETE /api/manual-portfolios/:id/transactions/:txId` | `manual_transactions` | Same |
| `DELETE /api/manual-portfolios/:id/positions/:key` | `manual_portfolios` | Same |
| `POST /api/debt-funds/import-screenshot` | `debt_funds` (has `tenant_id`) | No auth |
| `POST /api/debt-funds/:id/populate` | `debt_funds` (has `tenant_id`) | No auth |

---

## 5. Is the App Suitable for Private Internal Use?

**Yes — with caveats.**

### What supports this

- All 7 RLS pilot tables are correctly isolated with 14/14 passing tests.
- The 6 critical OPEN write routes from the original audit are now closed.
- The single active user (Ashok) is the owner of the only live tenant.
- All rows are currently 0-count on business data tables. There is no real
  tenant data at risk of cross-contamination.
- Route-level guards are in place for the full portfolio/snapshot/holdings
  lifecycle, AI insights, goals, rebalance targets, watchlist, decisions,
  triggers, catalysts, and most core data paths.

### Caveats

1. **FORCE RLS is not enabled.** The app DB user (`postgres`) bypasses all 7
   RLS policies. A bug in `withTenantDbContext` would silently cross tenants.
2. **Open import routes** (`private-investments/import-excel`,
   `private-equity/import`, `debt-funds/import-screenshot`) have no auth. A
   malicious caller with network access could inject data.
3. **`equity_holdings` and `snapshots` have no `tenant_id` column.** They are
   isolated only by the portfolio FK chain — no DB-level guarantee.
4. **Open theme mutation routes** (`POST /api/themes/:id/companies`,
   `POST /api/themes/:id/sources`) — any caller can add to any theme.
5. **`pms-industry-schemes` CREATE is open** — the 102-row global reference
   dataset can be modified by any unauthenticated caller.

**For a single trusted user on a private instance with no external network
exposure, these caveats are acceptable. For any multi-user or
internet-accessible deployment, they are not.**

---

## 6. What Must Be Done Before Invite-Only External Beta

The following are hard requirements before onboarding any external user:

| # | Requirement | Risk addressed |
|---|---|---|
| B1 | **Create a low-privilege app DB role** (non-superuser). Connect using it. | R-01, R-08: postgres owner bypass |
| B2 | **Enable FORCE ROW LEVEL SECURITY** on all 7 RLS-enabled tables. | R-01: owner bypass on live tables |
| B3 | **Add `tenant_id` to `equity_holdings` and `snapshots`**, backfill, apply NOT NULL. | R-06: core financial data unguarded |
| B4 | **Fix tenant-owned import routes**: `private-investments/import-excel`, `private-equity/import`, `debt-funds/import-screenshot` — require `resolveActiveTenantId` and stamp `tenantId` on all created rows. | §4 above |
| B5 | **Fix `POST /api/themes/:id/companies` and `POST /api/themes/:id/sources`** — require auth + tenant ownership of the parent theme. | §4 above |
| B6 | **Fix `POST /api/pms-industry-schemes` and `/bulk`** — require admin-level auth. | §3 above |
| B7 | **Fix `DELETE /api/cas/imports`** — scope to active tenant, not just `userId`. | §2c |
| B8 | **Fix `POST /api/mf/research-add`** — require auth + tenant context. | §4 above |
| B9 | **Audit and fix `peer-comps` route** (`updatePeer` without tenant context), then enable RLS on `peers`. | R-03 |
| B10 | **Rate limiting per session/IP** — prevent one caller from DOSing Yahoo Finance API quota or running runaway AI calls. | Not yet implemented |

---

## 7. Top 10 Remaining Security/Hardening Tasks (Ranked)

### Must do before external beta

| Rank | Task | Impact | Effort |
|---|---|---|---|
| 1 | **Create low-privilege `app_user` DB role + enable FORCE RLS on 7 tables** | Closes the owner-bypass gap that makes all current RLS policies conditional on application correctness. The single highest-leverage security change remaining. | Medium |
| 2 | **Add `tenant_id` to `equity_holdings` + `snapshots`, backfill, NOT NULL** | Core financial data (actual holdings, valuations) has no DB-level tenant isolation. Required before RLS can cover the full portfolio surface. | Medium-High |
| 3 | **Fix import routes for tenant-owned data** (`private-investments`, `private-equity`, `debt-funds` imports) | These open POST routes allow unauthenticated data injection into tenant-owned tables. | Medium |
| 4 | **Fix `POST /api/themes/:id/companies` and `:id/sources`** | Any unauthenticated caller can mutate tenant-owned theme data. | Low |
| 5 | **Fix `POST /api/pms-industry-schemes` and `/bulk`** | Global reference data with 102 live rows is open to unauthenticated write/creation. | Low |
| 6 | **Fix `DELETE /api/cas/imports` to use active tenant** | CAS import deletion is scoped to `userId` not `tenantId` — in a multi-tenant context a user with two tenants could inadvertently delete the wrong tenant's CAS portfolios. | Low |

### Should do before public launch

| Rank | Task | Impact | Effort |
|---|---|---|---|
| 7 | **Audit and fix `peer-comps` route** (`updatePeer` without auth/tenant), then enable RLS on `peers`** | Completes isolation of the company research surface. | Medium |
| 8 | **Enable RLS on `portfolios`, `equity_holdings`, `snapshots`** after B2/B3 above | Extends the DB-layer RLS guarantee to the entire portfolio surface. | High (depends on B2+B3) |
| 9 | **Fix SESSION-only global reference routes to require owner/admin role** (`PATCH /api/companies/:id`, `PATCH /api/pms-industry-schemes/:id`, `DELETE /api/mf-manager-history/:id`) | Currently any authenticated user can modify shared global records regardless of their tenant role. | Low |
| 10 | **Add rate limiting per session/tenant** for AI generation, Yahoo Finance, and bulk import routes | Prevents resource exhaustion and API quota abuse under multi-tenant load. | Medium |

---

## Summary Table

| Area | Status |
|---|---|
| RLS on 7 pilot tables | COMPLETE (14/14 tests pass each) |
| FORCE RLS | NOT DONE |
| Low-privilege DB role | NOT DONE |
| 6 critical open write routes | FIXED |
| Remaining OPEN tenant write routes | ~14 routes still open |
| SESSION-only global ref routes | 2 routes (companies PATCH, pms-schemes PATCH) |
| USERID-pattern tenant routes | ~9 routes |
| `equity_holdings` / `snapshots` tenant_id | NOT DONE |
| Import routes tenant-scoped | PARTIAL (some confirm flows have auth, upload steps do not) |
| Rate limiting | NOT DONE |
| **Private internal use** | **SUITABLE (with caveats)** |
| **Invite-only external beta** | **NOT READY** |
| **Public SaaS** | **NOT READY** |

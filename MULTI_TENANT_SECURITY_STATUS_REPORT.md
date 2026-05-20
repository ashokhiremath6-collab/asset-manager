# Equity Decision Desk — Multi-Tenant Security Status Report

**Date:** 2026-05-20  
**After:** Phase 7H (catalysts RLS complete)  
**Prepared by:** Agent audit  
**Status:** Planning document — no code changes

---

## Executive Summary

The Equity Decision Desk has a functioning multi-tenant architecture with
tenant isolation enforced at three layers: session/auth, application
(route guards + `withTenantDbContext`), and database (Row Level Security on
7 pilot tables). The foundational work is complete and provably correct on the
pilot tables.

However, the app is **not yet safe for external users**. The core gap is
that the majority of the business data surface — portfolios, equity holdings,
snapshots, mutual fund data, private investments, simulations, peers — is
protected only by application-layer guards, with no RLS backstop. Several
write/delete routes also lack tenant-level authentication entirely.

**Verdict:**
- Private internal use with one trusted tenant: **Mostly ready with caveats**
- Invite-only external beta: **Not ready** (open write routes + no RLS on core tables)
- Public SaaS / enterprise: **Not ready**

---

## 1. Architecture Summary

### Tenant model

```
tenants ──< tenant_members >── users
              role: owner | admin | analyst | viewer
```

- Each user has exactly one active tenant (resolved at request time by `resolveActiveTenantId`).
- Business tables carry a `tenant_id` NOT NULL foreign key.
- Group sharing (`groups`/`group_members`) is a legacy cross-user pattern that predates the tenant model. Groups are not tenant-scoped.

### Active tenant resolution

`resolveActiveTenantId(req, res)` — reads `req.session.activeTenantId`, falls back to the user's first tenant membership. Returns `null` and sends 401/403 if not authenticated or no membership found.

### withTenantDbContext

```typescript
withTenantDbContext(userId, tenantId, async () => { ... })
```

Sets `app.active_tenant_id` and `app.current_user_id` as PostgreSQL session
config for the duration of the callback's transaction. These are read by
`current_app_tenant_id()` inside RLS policies. Settings are cleared after the
transaction ends — confirmed by Tests 13a/13b in every RLS test suite.

### Route-level guards (pattern)

For mutating routes on RLS-enabled tables:

```
resolveActiveTenantId → checkTenantRole("analyst") [awaited] →
getCatalyst/getTrigger/etc (ownership) → assertRecordBelongsToTenant →
withTenantDbContext → storage method
```

For read routes:

```
resolveActiveTenantId → withTenantDbContext → storage method (tenant-filtered)
```

### RLS layer

28 policies across 7 tables. All follow the same helper:

```sql
current_app_tenant_id()  -- reads app.active_tenant_id from session config
```

`FORCE ROW LEVEL SECURITY` is **not** enabled. The app DB user (`postgres`)
owns all tables and bypasses RLS. See Risk R-01.

---

## 2. Security Improvements Completed

| Phase | Improvement |
|---|---|
| Pre-RLS | Critical snapshot data-leak fixed (cross-user portfolio snapshots exposed) |
| Pre-RLS | SESSION_SECRET hardcoded fallback removed |
| Pre-RLS | `tenant_id` column added and backfilled on all eligible tables |
| Pre-RLS | `tenant_id NOT NULL` migration applied |
| Pre-RLS | `withTenantDbContext` implemented; all 7 RLS tables' routes wrapped |
| Pre-RLS | PAN number lookup scoped to active tenant |
| Pre-RLS | AI insights scoped to active tenant |
| Pre-RLS | MF decision engine scoped to active tenant |
| Pre-RLS | Bulk metrics cache scoped via `getVisibleUserIds` (partial — see §5) |
| Phase 7A | RLS enabled: `rebalance_targets` (14/14 tests pass) |
| Phase 7B | RLS enabled: `goals` (14/14 tests pass) |
| Phase 7C | RLS enabled: `watchlist` (14/14 tests pass) |
| Phase 7D | RLS enabled: `notes` (pre-work: upsertNote fixed; 14/14 pass) |
| Phase 7E | RLS enabled: `decisions` (pre-work: getDecisionsByCompany fixed; 14/14 pass) |
| Phase 7F | *(Phase 7F not separately documented — decisions and triggers adjacent)* |
| Phase 7G | RLS enabled: `triggers` (pre-work: PATCH/DELETE were completely open; 14/14 pass) |
| Phase 7H | RLS enabled: `catalysts` (pre-work: PATCH/DELETE completely open, POST missing `await`; 14/14 pass) |

---

## 3. RLS Status

### Enabled tables — 7 of 28 tenant_id tables

| Table | Policies | Test script | Last result | FORCE |
|---|---|---|---|---|
| `rebalance_targets` | SELECT, INSERT, UPDATE, DELETE | `testRlsRebalanceTargets.ts` | 14/14 PASS | OFF |
| `goals` | SELECT, INSERT, UPDATE, DELETE | `testRlsGoals.ts` | 14/14 PASS | OFF |
| `watchlist` | SELECT, INSERT, UPDATE, DELETE | `testRlsWatchlist.ts` | 14/14 PASS | OFF |
| `notes` | SELECT, INSERT, UPDATE, DELETE | `testRlsNotes.ts` | 14/14 PASS | OFF |
| `decisions` | SELECT, INSERT, UPDATE, DELETE | `testRlsDecisions.ts` | 14/14 PASS | OFF |
| `triggers` | SELECT, INSERT, UPDATE, DELETE | `testRlsTriggers.ts` | 14/14 PASS | OFF |
| `catalysts` | SELECT, INSERT, UPDATE, DELETE | `testRlsCatalysts.ts` | 14/14 PASS | OFF |

`applyRlsPolicies.ts` runs on every startup (`npm run db:push && npm run db:rls && npm run dev`)
and is fully idempotent (DROP IF EXISTS before each CREATE).

### What RLS currently proves

1. A non-owner DB session without tenant context cannot read, write, update or
   delete any row on the 7 pilot tables.
2. A session with correct tenant context sees only its own rows.
3. A session with a mismatched `tenant_id` on INSERT is rejected at the
   DB layer.
4. Cross-tenant UPDATE and DELETE are silently filtered to 0 rows by USING.
5. Session config (`app.active_tenant_id`) does not leak between connections.
6. Two tenants can share a global company while maintaining fully independent
   catalyst/trigger/decision/note/watchlist/goal/rebalance data.

### What RLS does NOT yet prove

1. The app DB user (`postgres`) bypasses RLS entirely — FORCE not enabled.
2. RLS only covers 7 of the 28+ tenant-bearing tables. All other tables are
   protected only by application-layer guards.
3. No integration test exercises a full HTTP request through Express → RLS.
   The RLS tests verify the DB policy layer directly, not the route layer.
4. `equity_holdings`, `snapshots`, `simulation_holdings`, and
   `manual_transactions` have **no `tenant_id` column at all** — they are
   not candidates for the current RLS pattern and need a different strategy.

---

## 4. Tables Not Yet RLS-Enabled

### 4a. Tables with `tenant_id` — not yet under RLS

| Table | Rows | Risk | Recommendation |
|---|---|---|---|
| `portfolios` | 0 | **High** | Parent of equity_holdings, snapshots. Routes already use `resolveActiveTenantId`. Schedule after a child-table strategy is defined. |
| `peers` | 0 | **High** | `peer-comps` route calls `getPeersByCompany` (no auth) then silently calls `updatePeer` (no tenant context). **Blocked** — `peer-comps` must be audited and fixed first. |
| `private_investments` | 0 | **High** | Routes have `resolveActiveTenantId`. Pre-work likely minimal. |
| `private_equity_funds` | 0 | **High** | Routes have `resolveActiveTenantId`. Pre-work likely minimal. |
| `simulation_portfolios` | 0 | **Medium** | Routes have `resolveActiveTenantId`. Child table `simulation_holdings` has no `tenant_id` (see §4b). |
| `themes` | 0 | **Medium** | Child tables `theme_companies` and `theme_sources` have no `tenant_id`. Strategy needed before enabling RLS on parent. |
| `manual_portfolios` | 0 | **Medium** | Some child routes use old `userId` ownership pattern (see §5). Needs pre-work. |
| `debt_funds` | 0 | **Medium** | Routes have `resolveActiveTenantId`. Pre-work likely minimal. |
| `insurance_policies` | 0 | **Medium** | Routes have `resolveActiveTenantId`. Pre-work likely minimal. |
| `fixed_income_holdings` | 0 | **Medium** | Routes have `resolveActiveTenantId`. Pre-work likely minimal. |
| `mf_portfolio_snapshots` | 0 | **Medium** | Routes use `resolveActiveTenantId`. Child `mf_snapshot_funds` has no `tenant_id`. |
| `mf_performance_trackers` | 0 | **Low** | Routes have `resolveActiveTenantId`. |
| `ai_insights` | 0 | **Low** | Routes scoped to tenant. Straightforward candidate. |
| `researched_equities` | 0 | **Low** | No write routes visible. Mostly read cache. |
| `entities` | 0 | **Low** | Global entity registry — may be intentionally cross-tenant. Needs review. |
| `mutual_fund_data` | 0 | **Medium** | Hybrid design: global cache + tenant-specific tracking fields. Enabling RLS naively would break the global cache reads. Needs dedicated design. |
| `audit_events` / `audit_logs` | 0 | **Low** | Write-once from system. Low isolation risk. |
| `tenant_invitations` | 0 | **Low** | System table — access already gated by tenant membership. |
| `tenant_members` | 0 | **Low** | System table — managed via admin routes only. |
| `tenant_settings` | 0 | **Low** | System table — managed by owner/admin only. |

### 4b. Business data tables with NO `tenant_id` column

These tables cannot use the current `tenant_id = current_app_tenant_id()` RLS
pattern. They require a different isolation strategy.

| Table | Access pattern | Risk | Strategy needed |
|---|---|---|---|
| `equity_holdings` | Via `portfolio_id → portfolios.tenant_id` | **High** | Add `tenant_id` column + backfill from portfolio FK, or use JOIN-based RLS policy referencing `portfolios` |
| `snapshots` | Via `portfolio_id → portfolios.tenant_id` | **High** | Same as equity_holdings |
| `simulation_holdings` | Via `simulation_id → simulation_portfolios.tenant_id` | **Medium** | Add `tenant_id` or JOIN-based policy |
| `theme_companies` | Via `theme_id → themes.tenant_id` | **Medium** | Add `tenant_id` or JOIN-based policy |
| `theme_sources` | Via `theme_id → themes.tenant_id` | **Medium** | Add `tenant_id` or JOIN-based policy |
| `manual_transactions` | Via `portfolio_id → manual_portfolios.tenant_id` | **Medium** | Add `tenant_id` or JOIN-based policy |
| `mf_snapshot_funds` | Via `snapshot_id → mf_portfolio_snapshots.tenant_id` | **Low** | Add `tenant_id` or JOIN-based policy |
| `pms_cash_flows` | Tied to portfolio/PMS scheme | **Medium** | Investigate FK chain; add `tenant_id` |
| `pms_churn` | PMS admin data | **Low** | Investigate; may be global admin data |

---

## 5. Remaining Known Issues

### R-01 — FORCE ROW LEVEL SECURITY not enabled (Critical — deferred)

**Risk:** The app DB user (`postgres`) owns all tables and bypasses all RLS
policies. A bug in `withTenantDbContext` (e.g., an uncaught exception that
runs a query outside the context), a raw `db.query` call added without
wrapping, or a background job running as `postgres` will silently cross
tenant boundaries.

**Mitigation in place:** All 7 RLS tables' routes are wrapped in
`withTenantDbContext`. `assertRecordBelongsToTenant` provides a second
application-layer check before any mutating operation.

**What remains:** Create a low-privilege app DB role (e.g., `app_user`) with
`NOSUPERUSER NOCREATEDB NOCREATEROLE`, grant it only `SELECT/INSERT/UPDATE/DELETE`
on app tables, and set `FORCE ROW LEVEL SECURITY` on all RLS-enabled tables.
The app connection string would use this role instead of `postgres`.

**Priority:** Must do before external beta.

---

### R-02 — Open write/delete routes (High)

Routes that lack `resolveActiveTenantId` or equivalent session authentication:

| Route | Auth present | Notes |
|---|---|---|
| `PATCH /api/companies/:id` | **None** | `companies` is a global lookup table. Still should require admin auth to edit. |
| `DELETE /api/peers/:id` | **None** | Peer is a tenant-owned row. Any unauthenticated caller can delete any peer by ID. |
| `PATCH /api/cash-flows/:id` | **None** | PMS cash flows — no session check, no tenant check. |
| `DELETE /api/cash-flows/:id` | **None** | Same. |
| `PATCH /api/pms-industry-schemes/:id` | **None** | `pms_industry_schemes` has 102 live rows. Modification open to any caller. |
| `PATCH /api/pms-churn/:id` | **None** | No auth, no tenant. |

Routes using the old `userId` ownership pattern (not tenant-aware):

| Route | Pattern | Risk |
|---|---|---|
| `DELETE /api/manual-portfolios/:id/transactions/:txId` | `portfolio.userId !== userId` | Ownership enforced but not tenant-scoped. Group members bypass this if they share a userId. |
| `DELETE /api/manual-portfolios/:id/positions/:key` | Same | Same. |
| `DELETE /api/cas/imports` | `getUserId` only | No tenant scope — deletes all CAS portfolios belonging to the user, not scoped to active tenant. |
| `DELETE /api/mf-manager-history/:id` | `req.isAuthenticated()` only | No ownership check, no tenant check. Any authenticated user can delete any entry by ID. |

Routes with group-level ownership (not RLS-backed, but adequately protected for internal use):

| Route | Protection |
|---|---|
| `DELETE /api/groups/:id/members/:userId` | `getUserId` + group membership + admin role check |
| `DELETE /api/groups/:id` | `getUserId` + group admin check |

---

### R-03 — `peers` / `peer-comps` route (High — blocked)

`GET /api/companies/:id/peer-comps` (line ~2560):
1. Calls `getPeersByCompany(companyId)` — no auth, no tenant filter.
2. For each peer, asynchronously calls Yahoo Finance for metrics.
3. Silently calls `updatePeer(id, { ticker: resolvedTicker })` — a write
   operation with no tenant context, no auth, and no ownership check.

**Risk:** If RLS were enabled on `peers` today, the `updatePeer` write inside
`peer-comps` would silently fail (RLS USING violation returns 0 rows, not
an error). The route would stop caching ticker resolutions, causing
repeated Yahoo Finance calls. More critically, without RLS it can still
modify peers belonging to other tenants if a peer ID is known.

**Blocked by:** The `peer-comps` route needs to be redesigned before `peers`
can receive RLS.

---

### R-04 — `mutual_fund_data` hybrid design (Medium)

`mutual_fund_data` has a `tenant_id` column but serves dual purpose:
- Global cache rows (populated by the MF research tool for any user's query).
- Tenant-specific tracking rows (scheme performance linked to a portfolio).

Enabling RLS with `tenant_id = current_app_tenant_id()` would break global
cache reads. Needs a nullable `tenant_id` strategy (NULL = global, value =
tenant-specific) with a policy that allows SELECT on NULL rows.

---

### R-05 — `getVisibleUserIds` still used (Low — read-only, not a data leak)

Three remaining usages in `routes.ts` (lines 1920, 1943, 1958):

```typescript
getVisibleUserIds(req).then(ids => runBulkMetricsFetch(ids))
```

These are in the bulk equity metrics endpoint — a read-only cross-portfolio
view that intentionally aggregates holdings across a user's shared groups.
This is a deliberate design feature (cross-group portfolio view), not a
security bypass. The risk is low: it exposes metric data (tickers, prices)
to a user who already has group access, not raw portfolio or transaction data.

**Action:** Document as intentional, or migrate to tenant-level aggregate view.

---

### R-06 — `equity_holdings` and `snapshots` have no `tenant_id` (High)

These are the most sensitive financial data tables (actual holdings, valuations,
transaction histories) and have no `tenant_id` column. They are currently
isolated only by the portfolio FK chain (`equity_holdings.portfolio_id →
portfolios.tenant_id`). A bug in any route that bypasses portfolio ownership
checks would expose raw holdings data.

**Action before external beta:** Add `tenant_id` columns to `equity_holdings`
and `snapshots`, backfill from the portfolio FK, and add NOT NULL constraint.

---

### R-07 — Background jobs / imports / CAS parser (Medium)

The CAS import flow parses NSDL/CDSL PDFs and inserts portfolios, holdings,
and MF data. The insertion path uses `getUserId` (not `tenantId`) in several
places and does not wrap DB work in `withTenantDbContext`. A background import
for one user could insert rows with the wrong or missing tenant context.

---

### R-08 — No dedicated low-privilege app DB role (High — related to R-01)

All app connections use the `postgres` superuser. This means:
- RLS is bypassed entirely (owner bypass).
- A SQL injection or ORM misconfiguration would have full DB access.

---

## 6. Launch-Readiness Assessment

| Scenario | Rating | Key blockers |
|---|---|---|
| **Private internal use** (Ashok, single trusted tenant, 0 external users) | **Mostly ready with caveats** | R-02 open write routes are a risk even internally; R-01 (no FORCE) means a bug in `withTenantDbContext` would silently bypass RLS |
| **Invite-only external beta** (2–5 known users, separate tenants) | **Not ready** | R-02 open routes + R-06 no tenant_id on equity_holdings/snapshots + R-01 no FORCE + R-08 postgres superuser |
| **Public SaaS** | **Not ready** | All of the above, plus: R-03 peers/peer-comps, R-04 mutual_fund_data, R-07 CAS import, no rate limiting, no audit trail enforcement, no GDPR/data deletion flows |
| **Enterprise / family office** | **Not ready** | All public SaaS blockers plus: no SOC2 audit trail, no row-level export controls, no data residency options |

---

## 7. Recommendation: Pause RLS Table Expansion

**Yes — this is the right place to pause.**

### Why 7 tables is enough to prove the pattern

The 7 pilot tables (rebalance_targets, goals, watchlist, notes, decisions,
triggers, catalysts) cover the full range of structural patterns:
- Simple per-tenant CRUD (goals, watchlist, rebalance_targets).
- Per-company, per-tenant data (notes, decisions, triggers, catalysts).
- Routes that were completely open before pre-work (triggers, catalysts PATCH/DELETE).
- Routes with missing-`await` bugs (triggers POST, catalysts POST).

All patterns are now understood, tested (14 scenarios each), documented, and
idempotent in `applyRlsPolicies.ts`. The pattern is proven. Adding more tables
mechanically before fixing the foundational gaps is the wrong order.

### Why the next stage should be targeted audits, not table expansion

The remaining high-risk items (R-01 through R-08) cannot be resolved by
adding more RLS policies. They require:
- Schema changes (`equity_holdings`, `snapshots`).
- Route redesign (`peer-comps`, CAS imports).
- DB infrastructure change (low-privilege role + FORCE).
- Policy design decisions (`mutual_fund_data` hybrid).

Expanding RLS to 10 more tables while leaving the app DB user as `postgres`
provides false assurance — the owner bypass means all 10 new policies are
inert unless `FORCE ROW LEVEL SECURITY` is also enabled.

### What should be done before onboarding any external user

See §8 (next actions) — the "Must do before external beta" list.

---

## 8. Recommended Next Actions

### Must do before external beta (external user safety)

| Priority | Action | Phase | Risk addressed |
|---|---|---|---|
| 1 | **Create a low-privilege app DB role** (`app_user`, no superuser). Update `DATABASE_URL` to use it. | Phase 8A | R-01, R-08 |
| 2 | **Enable FORCE ROW LEVEL SECURITY** on all 7 currently-RLS-enabled tables. | Phase 8B | R-01 |
| 3 | **Fix R-02 open write routes**: `DELETE /api/peers/:id`, `PATCH/DELETE /api/cash-flows/:id`, `PATCH /api/pms-industry-schemes/:id`, `PATCH /api/pms-churn/:id`, `PATCH /api/companies/:id`. | Phase 8C | R-02 |
| 4 | **Add `tenant_id` to `equity_holdings` and `snapshots`**, backfill from portfolio FK, apply NOT NULL. | Phase 8D | R-06 |
| 5 | **Audit and fix `peer-comps` route** (`updatePeer` without tenant context). Then enable RLS on `peers`. | Phase 8E | R-03 |
| 6 | **Fix manual portfolio transaction/position delete routes** to use `resolveActiveTenantId` instead of `userId` ownership pattern. | Phase 8C | R-02 |

### Should do before public launch

| Priority | Action | Phase | Risk addressed |
|---|---|---|---|
| 7 | **Enable RLS on core portfolio tables** after equity_holdings has tenant_id: `portfolios`, `equity_holdings`, `snapshots`. | Phase 8F | Completeness |
| 8 | **Design and implement `mutual_fund_data` RLS strategy** (NULL tenant_id = global cache; non-NULL = tenant row). | Phase 8G | R-04 |
| 9 | **Fix CAS import path** to use `withTenantDbContext` and stamp `tenantId` on all created portfolios/holdings. | Phase 8H | R-07 |
| 10 | **Migrate `getVisibleUserIds` bulk metrics** to a tenant-level aggregate or document as intentional group-share feature. | Phase 8I | R-05 |

### Can wait (post-launch hardening)

| Action | Notes |
|---|---|
| Enable RLS on `private_investments`, `private_equity_funds`, `debt_funds`, `insurance_policies`, `fixed_income_holdings` | Low data volume; routes already tenant-scoped. Can follow the Phase 7G/7H template exactly. |
| Enable RLS on `simulation_portfolios`, `themes` | Requires child-table strategy first (simulation_holdings, theme_companies). |
| Enable RLS on `ai_insights`, `mf_performance_trackers`, `researched_equities` | Low risk; routes already scoped. Can be batched. |
| Audit trail enforcement | Ensure `audit_events`/`audit_logs` write-path is tenant-stamped and cannot be deleted by tenants. |
| GDPR / data deletion | Full tenant data deletion flow for offboarding. |
| Rate limiting per tenant | Prevent one tenant from DOSing another's Yahoo Finance quota. |

---

## Risk Register Summary

| ID | Risk | Severity | Status |
|---|---|---|---|
| R-01 | FORCE RLS not enabled — postgres owner bypasses all RLS | Critical | **Open** |
| R-02 | Open write/delete routes (peers, cash-flows, pms-churn, companies PATCH) | High | **Open** |
| R-03 | peer-comps route writes peers without tenant context | High | **Blocked** (needs redesign) |
| R-04 | mutual_fund_data hybrid global/tenant design | Medium | **Deferred** (needs design) |
| R-05 | getVisibleUserIds in bulk metrics (read-only cross-tenant) | Low | **Accepted** (intentional feature) |
| R-06 | equity_holdings and snapshots have no tenant_id column | High | **Open** |
| R-07 | CAS import path not fully tenant-scoped | Medium | **Open** |
| R-08 | App DB user is postgres superuser | High | **Open** |

---

## Appendix: Full Table Inventory

### Tables with RLS enabled (7)
`catalysts`, `decisions`, `goals`, `notes`, `rebalance_targets`, `triggers`, `watchlist`

### Tables with `tenant_id`, RLS not yet enabled (21)
`ai_insights`, `audit_events`, `audit_logs`, `debt_funds`, `entities`,
`fixed_income_holdings`, `insurance_policies`, `manual_portfolios`,
`mf_performance_trackers`, `mf_portfolio_snapshots`, `mutual_fund_data`,
`peers`, `portfolios`, `private_equity_funds`, `private_investments`,
`researched_equities`, `simulation_portfolios`, `tenant_invitations`,
`tenant_members`, `tenant_settings`, `themes`

### Tables without `tenant_id` — business data (need column + strategy)
`equity_holdings`, `snapshots`, `simulation_holdings`, `theme_companies`,
`theme_sources`, `manual_transactions`, `mf_snapshot_funds`, `pms_cash_flows`,
`pms_churn`

### Tables without `tenant_id` — global / infrastructure (intentional)
`companies`, `app_settings`, `entity_aliases`, `groups`, `group_members`,
`mf_manager_history`, `mf_performance_checkpoints`, `pe_industry_funds`,
`pms_industry_schemes`, `profiles`, `session`, `system_cache`, `tenants`,
`users`

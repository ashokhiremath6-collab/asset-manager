# Multi-Tenant Phase 6B — Planning Document

**Date**: 2026-05-19  
**Status**: PLANNING ONLY — no code changed  
**Purpose**: Full inventory of remaining `getVisibleUserIds` call sites + recommended Phase 6B implementation sequence

---

## Background

Phase 5 converted the 11 priority tables (portfolios, manual_portfolios, notes, watchlist, decisions, researched_equities, debt_funds, insurance_policies, fixed_income_holdings, mf_portfolio_snapshots, mf_performance_trackers) to `tenantId`-filtered storage calls and added `assertRecordBelongsToTenant` to all mutating routes.

Phase 6A added authentication and tenant gates to portfolio sub-routes and the checkpoint DELETE.

What remains: every route that still calls `getVisibleUserIds(req)` and passes the resulting userId array to a storage function that queries a tenant-scoped table.

**Critical requirement**: All Group A routes must be converted before RLS can be enabled, because PostgreSQL RLS will filter rows by `tenant_id = current_setting('app.tenant_id')`. If the app-level routes do not set the session variable correctly, those queries will return empty results or error silently after RLS activation.

---

## Tables With `tenant_id` (confirmed from schema.ts)

| Table | tenant_id | Notes |
|---|---|---|
| entities | ✓ | |
| portfolios | ✓ | |
| notes | ✓ | Fixed Phase 5 |
| peers | ✓ | Fixed Phase 5 (via company-dossier) |
| catalysts | ✓ | Fixed Phase 5 |
| triggers | ✓ | Fixed Phase 5 |
| decisions | ✓ | Fixed Phase 5 |
| watchlist | ✓ | Fixed Phase 5 (list endpoint); secondary uses in earnings/market routes remain |
| themes | ✓ | |
| mutual_fund_data | ✓ | Hybrid split; annotation rows are tenant-specific |
| private_investments | ✓ | |
| private_equity_funds | ✓ | |
| simulation_portfolios | ✓ | |
| mf_portfolio_snapshots | ✓ | Fixed Phase 5 |
| mf_performance_trackers | ✓ | Fixed Phase 5 |
| goals | ✓ | |
| rebalance_targets | ✓ | |
| audit_events | ✓ | |
| ai_insights | ✓ | |
| debt_funds | ✓ | Fixed Phase 5 |
| insurance_policies | ✓ | Fixed Phase 5 |
| fixed_income_holdings | ✓ | Fixed Phase 5 |
| researched_equities | ✓ | |
| manual_portfolios | ✓ | Fixed Phase 5 |

**Global reference tables (no tenant_id — safe to query without tenant filter):**  
`companies`, `pms_industry_schemes`, `pe_industry_funds`, `pms_churn`, system cache, `mf_scheme_metadata` (AMFI seed)

**Snapshots** (`portfolio_snapshots`): no direct `tenant_id` column, but are children of `portfolios` via `portfolioId` FK. Effective tenant scope is inherited from the parent portfolio. Any route fetching snapshots by userId must be converted to filter by tenant via portfolioId.

---

## Complete `getVisibleUserIds` Call-Site Inventory

### Routes Table

| # | Line | Route | Storage Function(s) Called | Tables Touched | Has tenant_id | Returns Tenant-Specific Data | Risk | Recommended Fix |
|---|---|---|---|---|---|---|---|---|
| 1 | 479 | `GET /api/portfolios` | getPortfolios, getEntities | portfolios, entities | ✓ both | Yes — main portfolio list | **CRITICAL** | resolveActiveTenantId → getPortfolios(undefined, tenantId), getEntities(undefined, tenantId) |
| 2 | 489 | `GET /api/portfolios/foreign-summary` | getPortfolios | portfolios | ✓ | Yes — foreign portfolio totals | **HIGH** | resolveActiveTenantId → getPortfolios(undefined, tenantId) |
| 3 | 524 | `GET /api/portfolios/pms-list` | getPortfolios, getEntities | portfolios, entities | ✓ both | Yes — PMS portfolio names and values | **HIGH** | resolveActiveTenantId → tenantId paths for both |
| 4 | 568 | `GET /api/portfolios/pms-summary` | getPortfolios | portfolios | ✓ | Yes — PMS aggregate totals | **HIGH** | resolveActiveTenantId → getPortfolios(undefined, tenantId) |
| 5 | 595 | `GET /api/portfolios/debt-fund-consolidated` | getPortfolios, getEntities | portfolios, entities | ✓ both | Yes — debt fund holdings | **HIGH** | resolveActiveTenantId → tenantId paths |
| 6 | 639 | `GET /api/portfolios/mf-consolidated` | getPortfolios | portfolios | ✓ | Yes — MF holdings | **HIGH** | resolveActiveTenantId → getPortfolios(undefined, tenantId) |
| 7 | 693 | Inside `GET /api/portfolios/:id` | getEntities (name enrichment only) | entities | ✓ | Display name only — portfolio already tenant-verified | **LOW** | Acceptable: portfolio is tenant-checked; entity enrichment is display-only. Defer. |
| 8 | 754 | Inside `GET /api/portfolios/:id/summary` | getEntities (name enrichment only) | entities | ✓ | Display name only — portfolio already tenant-verified | **LOW** | Same as #7 — defer |
| 9 | 777 | `GET /api/entities` | getEntities | entities | ✓ | Yes — all client entities | **HIGH** | resolveActiveTenantId → getEntities(undefined, tenantId) |
| 10 | 867 | Inside `POST /api/import/cas-pdf` (attempt 1) | getEntities for PAN unlock only | entities | ✓ | PAN numbers read for password auto-try | **MEDIUM** | Restrict PAN lookup to active tenant's entities only |
| 11 | 1137 | Inside `POST /api/import/cas-pdf` (attempt 2) | getEntities for PAN unlock only | entities | ✓ | PAN numbers read for password auto-try | **MEDIUM** | Same as #10 |
| 12 | 1362 | `GET /api/snapshots` | getSnapshotsByUserIds | portfolio_snapshots (via portfolioId) | via FK | Yes — all portfolio snapshots | **HIGH** | resolveActiveTenantId → new getSnapshotsByTenantId(tenantId) |
| 13 | 1395 | `DELETE /api/snapshots/:id` | getPortfolios (ownership check) | portfolios | ✓ | Ownership guard — uses userId list | **HIGH** | Replace userId check with resolveActiveTenantId + assertRecordBelongsToTenant on portfolio |
| 14 | 1536 | Inside `GET /api/snapshots/:id/performance` | getPortfolios (market field lookup only) | portfolios | ✓ | Market field only (India/US), not gating | **MEDIUM** | Replace with direct getPortfolio(portfolioId) — no userId needed |
| 15 | 1644 | `PATCH /api/holdings/:id` | getPortfolios (ownership check) | portfolios | ✓ | Ownership guard — uses userId list | **HIGH** | resolveActiveTenantId + assertRecordBelongsToTenant on portfolio |
| 16 | 1664 | `GET /api/companies/by-portfolio` | getPortfolios, getSnapshotsByUserIds | portfolios, snapshots | ✓ (portfolios) | Yes — cross-portfolio company grouping | **HIGH** | resolveActiveTenantId → tenantId paths; new getSnapshotsByTenantId |
| 17 | 1707 | Inside `GET /api/companies/by-portfolio` | getEntities | entities | ✓ | Entity name enrichment within same route | **HIGH** | Same route as #16 — convert together |
| 18 | 1770 | Inside `GET /api/companies/by-portfolio` | getResearchedEquityIds | researched_equities | ✓ | Researched equity IDs — tenant-specific watchlist | **HIGH** | Same route as #16 — getResearchedEquityIds(undefined, tenantId) already supported |
| 19 | 1895, 1918, 1933 | `GET /api/companies/bulk-metrics` | runBulkMetricsFetch(visibleIds) → getCompanies() | companies (global ref) | **No** | No — companies is global reference data | **LOW** | No change needed. visibleIds are passed to runBulkMetricsFetch but it calls getCompanies() which is global. Safe. |
| 20 | 2168 | `GET /api/themes` | getThemes | themes | ✓ | Yes — investment themes | **HIGH** | resolveActiveTenantId → getThemes(undefined, tenantId) |
| 21 | 2548 | `GET /api/dashboard/classification` | getPortfolios | portfolios | ✓ | Yes — classification breakdown | **HIGH** | resolveActiveTenantId → getPortfolios(undefined, tenantId) |
| 22 | 2661 | `GET /api/dashboard` | getPortfolios, getEntities | portfolios, entities | ✓ both | Yes — main dashboard aggregate | **CRITICAL** | resolveActiveTenantId → tenantId paths for both |
| 23 | 3679, 3686 | `POST /api/mf-data/bulk-refresh` | getPortfolios, getSnapshotsByUserIds | portfolios, snapshots | ✓ (portfolios) | Yes — mutates MF data by refreshing values | **HIGH** | resolveActiveTenantId → tenantId paths; new getSnapshotsByTenantId |
| 24 | 4456 | `POST /api/private-investments/bulk-create` | getPrivateInvestments (dedup check) | private_investments | ✓ | Yes — mutating; dedup crosses tenants | **HIGH** | resolveActiveTenantId → getPrivateInvestments(undefined, tenantId) |
| 25 | 4510 | `GET /api/private-investments` | getPrivateInvestments | private_investments | ✓ | Yes | **HIGH** | resolveActiveTenantId → tenantId path |
| 26 | 4519 | `GET /api/private-investments/summary` | getPrivateInvestments, getEntities | private_investments, entities | ✓ both | Yes | **HIGH** | resolveActiveTenantId → tenantId paths |
| 27 | 4878 | `POST /api/private-equity/bulk-create` | getPrivateEquityFunds (dedup check) | private_equity_funds | ✓ | Yes — mutating; dedup crosses tenants | **HIGH** | resolveActiveTenantId → getPrivateEquityFunds(undefined, tenantId) |
| 28 | 4928 | `GET /api/private-equity` | getPrivateEquityFunds | private_equity_funds | ✓ | Yes | **HIGH** | resolveActiveTenantId → tenantId path |
| 29 | 4937 | `GET /api/private-equity/summary` | getPrivateEquityFunds | private_equity_funds | ✓ | Yes | **HIGH** | resolveActiveTenantId → tenantId path |
| 30 | 5070 | `GET /api/simulations` | getSimulationPortfolios | simulation_portfolios | ✓ | Yes | **HIGH** | resolveActiveTenantId → getSimulationPortfolios(undefined, tenantId) |
| 31 | 5308 | `POST /api/mf-decision-engine` | storage.getVisibleUserIds → buildMfFundInputs | MF portfolio snapshots/data | via FK | Yes — runs fund scoring across visible portfolios | **HIGH** | resolveActiveTenantId; pass tenantId to buildMfFundInputs |
| 32 | 5906 | Inside `GET /api/market/sector-heatmap` | getSnapshotsByUserIds (try/catch block) | snapshots | via FK | Holdings overlay on public sector ETF data — fails gracefully if empty | **MEDIUM** | Replace with getSnapshotsByTenantId; or use portfolio-first approach. Public sector data still returns correctly if holdings empty. |
| 33 | 5931 | `GET /api/market/insider-activity` | getPortfolios | portfolios | ✓ | Yes — portfolio tickers for insider activity lookup | **HIGH** | resolveActiveTenantId → getPortfolios(undefined, tenantId) |
| 34 | 6017 | `GET /api/market/earnings` | getPortfolios | portfolios | ✓ | Yes — portfolio + watchlist tickers for earnings | **HIGH** | resolveActiveTenantId → tenantId path |
| 35 | 6059 | Inside `GET /api/market/earnings` | getWatchlist | watchlist | ✓ | Yes — secondary source of tickers | **HIGH** | getWatchlist(undefined, tenantId) — already has tenantId path from Phase 5 |
| 36 | 6269 | `GET /api/goals` | getGoals | goals | ✓ | Yes | **HIGH** | resolveActiveTenantId → getGoals(undefined, tenantId) |
| 37 | 6295 | `GET /api/rebalance-targets` | getRebalanceTargets | rebalance_targets | ✓ | Yes | **HIGH** | resolveActiveTenantId → getRebalanceTargets(undefined, tenantId) |
| 38 | 6318 | `GET /api/audit-events` | getAuditEvents | audit_events | ✓ | Yes — activity log | **HIGH** | resolveActiveTenantId → getAuditEvents(limit, tenantId) |
| 39 | 6352, 6354 | `GET /api/analytics/correlation` | getPortfolios, getSnapshotsByUserIds | portfolios, snapshots | ✓ (portfolios) | Yes — correlation across holdings | **HIGH** | resolveActiveTenantId → tenantId paths; new getSnapshotsByTenantId |
| 40 | 6449 | `GET /api/ai-insights` | getAiInsights, getAiInsightsByType | ai_insights | ✓ | Yes — AI-generated portfolio analysis | **HIGH** | resolveActiveTenantId → getAiInsights(tenantId) |
| 41 | 6582 | Inside `POST /api/import/cas-pdf` (attempt 3) | getEntities for PAN unlock only | entities | ✓ | PAN numbers read for password auto-try | **MEDIUM** | Same as #10 and #11 |
| 42 | 7452 | Inside `POST /api/mf-performance-trackers/:id/run-checkpoint` | getPortfolios, getEntities | portfolios, entities | ✓ both | Yes — enriches checkpoint with current MF portfolio values | **HIGH** | resolveActiveTenantId → tenantId paths (tracker ownership already checked earlier in same route) |

---

## Risk Classification

### Group A — Must Fix Before RLS (31 call sites across 26 routes)

Anything touching portfolios, entities, themes, goals, rebalance_targets, audit_events, private_investments, private_equity_funds, simulation_portfolios, ai_insights, researched_equities, watchlist (secondary uses), snapshots (portfolio-owned):

`GET /api/portfolios` · `/foreign-summary` · `/pms-list` · `/pms-summary` · `/debt-fund-consolidated` · `/mf-consolidated`  
`GET /api/entities`  
`GET /api/snapshots` · `DELETE /api/snapshots/:id` · `PATCH /api/holdings/:id`  
`GET /api/companies/by-portfolio`  
`GET /api/themes`  
`GET /api/dashboard` · `GET /api/dashboard/classification`  
`POST /api/mf-data/bulk-refresh`  
`POST /api/private-investments/bulk-create` · `GET /api/private-investments` · `GET /api/private-investments/summary`  
`POST /api/private-equity/bulk-create` · `GET /api/private-equity` · `GET /api/private-equity/summary`  
`GET /api/simulations`  
`POST /api/mf-decision-engine`  
`GET /api/market/insider-activity` · `GET /api/market/earnings` · `GET /api/analytics/correlation`  
`GET /api/goals` · `GET /api/rebalance-targets` · `GET /api/audit-events`  
`GET /api/ai-insights`  
Inside `POST /api/mf-performance-trackers/:id/run-checkpoint`

### Group B — Can Safely Wait (4 call sites, 3 locations)

| Location | Why safe to defer |
|---|---|
| L693 — entity enrichment inside `GET /api/portfolios/:id` | Portfolio already tenant-verified by assertRecordBelongsToTenant; entity lookup is display-only (name). In the worst case the name appears as null. |
| L754 — entity enrichment inside `GET /api/portfolios/:id/summary` | Same reasoning. Portfolio is already tenant-checked. |
| L1536 — market field lookup inside `GET /api/snapshots/:id/performance` | Not a gating check. Snapshot performance route has no tenant check at all (a separate concern). The market field defaults to "India" — not a data exposure risk. |
| L1895, 1918, 1933 — `GET /api/companies/bulk-metrics` | `runBulkMetricsFetch` calls `getCompanies()` which is a **global reference table** with no `tenant_id`. User IDs passed in are not actually used for scoping sensitive data. No change needed. |

### Group C — Requires Assessment (3 call sites, same pattern)

| Location | Concern |
|---|---|
| L867, L1137, L6582 — CAS PDF PAN auto-try (three separate import routes) | These read `entity.panNumber` values from *all visible users* to attempt PDF password unlock. In a multi-tenant deployment, this means a user's PANs could be tried against another tenant's PDF. The functional risk: if restricted to own-tenant PANs only, a CAS PDF import for a user whose PAN is in a different entity record may fail to auto-unlock. **Recommendation**: Fix to use only the active tenant's entities. Accept the rare unlock failure trade-off. |

---

## Storage Functions Needing New `tenantId` Overloads

| Storage Function | Currently Accepts | Needs |
|---|---|---|
| `getEntities(userId?)` | userId array | `tenantId?` fast-path (same pattern as Phase 5) |
| `getSnapshotsByUserIds(userIds)` | userId array | New `getSnapshotsByTenantId(tenantId)`: SELECT snapshots WHERE portfolioId IN (SELECT id FROM portfolios WHERE tenant_id = ?) |
| `getThemes(userId?)` | userId array | `tenantId?` fast-path |
| `getPrivateInvestments(userId?)` | userId array | `tenantId?` fast-path |
| `getPrivateEquityFunds(userId?)` | userId array | `tenantId?` fast-path |
| `getSimulationPortfolios(userId?)` | userId array | `tenantId?` fast-path |
| `getGoals(userId?)` | userId array | `tenantId?` fast-path |
| `getRebalanceTargets(userId?)` | userId array | `tenantId?` fast-path |
| `getAuditEvents(limit, userId?)` | userId array | `tenantId?` fast-path (or separate param) |
| `getAiInsights(userId?)` | userId array | `tenantId?` fast-path |
| `getAiInsightsByType(type, userId?)` | userId array | `tenantId?` fast-path |

Already have `tenantId` fast-paths from Phase 5: `getPortfolios`, `getDecisions`, `getWatchlist`, `getResearchedEquityIds`, `getMfPortfolioSnapshots`, `getDebtFunds`, `getFixedIncomeHoldings`, `getInsurancePolicies`, `getMfPerformanceTrackers`, `getManualPortfolios`.

All new fast-paths follow the same backward-compatible pattern:
```typescript
async getXxx(userId?: UserIdFilter, tenantId?: string): Promise<Xxx[]> {
  if (tenantId) return db.select().from(xxxTable).where(eq(xxxTable.tenantId, tenantId))...;
  if (userId) return db.select().from(xxxTable).where(inArray(xxxTable.userId, ...))...;
  return db.select().from(xxxTable)...;
}
```

`getSnapshotsByTenantId` requires a JOIN (snapshots have no own `tenant_id`):
```sql
SELECT s.*
FROM portfolio_snapshots s
JOIN portfolios p ON s.portfolio_id = p.id
WHERE p.tenant_id = $1
ORDER BY s.created_at DESC
```

---

## Recommended Phase 6B Sub-Phases

---

### Phase 6B-1 — Core List Routes (portfolios, entities, themes, goals, rebalance-targets, audit-events)

**Exact routes:**
- `GET /api/portfolios` (L479)
- `GET /api/portfolios/foreign-summary` (L489)
- `GET /api/portfolios/pms-list` (L524)
- `GET /api/portfolios/pms-summary` (L568)
- `GET /api/portfolios/debt-fund-consolidated` (L595)
- `GET /api/portfolios/mf-consolidated` (L639)
- `GET /api/entities` (L777)
- `GET /api/themes` (L2168)
- `GET /api/dashboard` (L2661) ← **CRITICAL — main dashboard**
- `GET /api/dashboard/classification` (L2548)
- `GET /api/goals` (L6269)
- `GET /api/rebalance-targets` (L6295)
- `GET /api/audit-events` (L6318)

**Storage helpers needed:**
- `getEntities(userId?, tenantId?)` — add `tenantId` fast-path
- `getThemes(userId?, tenantId?)` — add `tenantId` fast-path
- `getGoals(userId?, tenantId?)` — add `tenantId` fast-path
- `getRebalanceTargets(userId?, tenantId?)` — add `tenantId` fast-path
- `getAuditEvents(limit, userId?, tenantId?)` — add `tenantId` fast-path

**Pattern for every route:**
```
resolveActiveTenantId(req, res) → getPortfolios(undefined, tenantId)
```

**Expected risk:** Low — these are pure reads with straightforward `tenantId` substitution. No ownership assertion needed (the tenantId filter at the storage layer is sufficient for list queries).

**How to test:** After the change, log in as User A (Tenant A), view portfolios — should see only Tenant A portfolios. Log in as User B (Tenant B) — should see only Tenant B data. Dashboard grand total should reflect only the active tenant's portfolios.

**Rollback risk:** Low — the `tenantId` fast-path in storage is additive; callers without `tenantId` still work as before.

---

### Phase 6B-2 — Snapshots, Holdings PATCH, and Company Dossier / Research Routes

**Exact routes:**
- `GET /api/snapshots` (L1362)
- `DELETE /api/snapshots/:id` (L1395) — replace userId ownership check with tenant check
- `PATCH /api/holdings/:id` (L1644) — replace userId ownership check with tenant check
- `GET /api/companies/by-portfolio` (L1664, 1707, 1770) — getPortfolios, getSnapshotsByUserIds, getEntities, getResearchedEquityIds

**Storage helpers needed:**
- `getSnapshotsByTenantId(tenantId)` — **new function**: SELECT snapshots JOIN portfolios ON portfolioId = portfolios.id WHERE portfolios.tenant_id = ?
- `getEntities` — already added in 6B-1

**Additional considerations:**
- `DELETE /api/snapshots/:id`: currently guards with `portfolio.userId in visibleIds`. Replace with `resolveActiveTenantId` → `getPortfolio(snap.portfolioId)` → `assertRecordBelongsToTenant(portfolio, tenantId, res)`. Pattern already established.
- `PATCH /api/holdings/:id`: same pattern — fetch holding → fetch snapshot → fetch portfolio → `assertRecordBelongsToTenant(portfolio)`.
- `GET /api/companies/by-portfolio` is a complex composite route. Must replace both `getPortfolios(visibleIds)` and the `getSnapshotsByUserIds(visibleIds)` call with their `tenantId` equivalents in the same route.

**Expected risk:** Medium — `getSnapshotsByTenantId` is a new storage function requiring a JOIN; needs careful testing. The `DELETE /api/snapshots/:id` and `PATCH /api/holdings/:id` ownership changes are low-risk pattern swaps.

**How to test:** Verify that `GET /api/companies/by-portfolio` only returns companies present in Tenant A's portfolios when called as Tenant A. Verify snapshot delete and holding PATCH fail with 404 when given a cross-tenant ID.

**Rollback risk:** Medium for the new `getSnapshotsByTenantId` JOIN query — must verify it returns correct snapshot ordering and does not break routes that depend on snapshot recency ordering.

---

### Phase 6B-3 — Private Investments, PE Funds, Simulation Portfolios

**Exact routes:**
- `GET /api/private-investments` (L4510)
- `GET /api/private-investments/summary` (L4519)
- `POST /api/private-investments/bulk-create` (L4456) — dedup check + createPrivateInvestment (needs tenantId stamped on new records)
- `GET /api/private-equity` (L4928)
- `GET /api/private-equity/summary` (L4937)
- `POST /api/private-equity/bulk-create` (L4878) — same concern as above
- `GET /api/simulations` (L5070)

**Storage helpers needed:**
- `getPrivateInvestments(userId?, tenantId?)` — add `tenantId` fast-path
- `getPrivateEquityFunds(userId?, tenantId?)` — add `tenantId` fast-path
- `getSimulationPortfolios(userId?, tenantId?)` — add `tenantId` fast-path

**Additional considerations:**
- `POST /api/private-investments/bulk-create` and `POST /api/private-equity/bulk-create`: Currently call `createPrivateInvestment({ ...data, userId })` — must also pass `tenantId` when creating new records, otherwise new records will have `tenantId = null` and become globally visible.
- Need to verify the `createPrivateInvestment` and `createPrivateEquityFund` storage functions accept and persist `tenantId`.

**Expected risk:** Medium — the bulk-create routes have complex dedup + upsert logic. The tenantId scoping on dedup check is straightforward, but the `tenantId` stamp on newly created records must be verified.

**How to test:** Create a private investment as Tenant A. Log in as Tenant B — should not appear in their list. Create the same investment as Tenant B — should create a separate record, not merge with Tenant A's.

**Rollback risk:** Low for GET routes. Medium for bulk-create routes due to the new `tenantId` stamp on created records — any missed stamp would leave orphaned null-tenantId records.

---

### Phase 6B-4 — Aggregation, Market, Analytics, AI, MF Engine Routes

**Exact routes:**
- `GET /api/market/sector-heatmap` (L5906) — holdings overlay inside try/catch
- `GET /api/market/insider-activity` (L5931)
- `GET /api/market/earnings` (L6017, 6059)
- `GET /api/analytics/correlation` (L6352, 6354)
- `GET /api/ai-insights` (L6449)
- `POST /api/mf-data/bulk-refresh` (L3679, 3686)
- `POST /api/mf-decision-engine` (L5308)
- Inside `POST /api/mf-performance-trackers/:id/run-checkpoint` (L7452)
- CAS PDF PAN auto-try: L867, L1137, L6582 (three import routes)

**Storage helpers needed:**
- `getAiInsights(userId?, tenantId?)` — add `tenantId` fast-path
- `getAiInsightsByType(type, userId?, tenantId?)` — add `tenantId` fast-path
- `getSnapshotsByTenantId` — already added in 6B-2

**Additional considerations:**
- `POST /api/mf-decision-engine` calls `buildMfFundInputs(visibleIds)` at the route level using `storage.getVisibleUserIds(getUserId(req))` (direct storage call, not the helper). This function needs the same treatment: accept tenantId and filter MF portfolios/snapshots by it.
- `POST /api/mf-data/bulk-refresh` is a mutating action (refreshes NAV values) — must be scoped to only the active tenant's portfolios.
- `GET /api/market/earnings` uses `getWatchlist(visibleUserIds)` — the `getWatchlist` function already has a `tenantId` fast-path from Phase 5; just replace `getVisibleUserIds(req)` with the tenantId call.
- `POST /api/mf-performance-trackers/:id/run-checkpoint`: the tracker is already fetched at the top of this route. At line 7452, a secondary `getPortfolios` call is made to enrich checkpoint data. This should use `tenantId` derived from the tracker (tracker.tenantId) rather than a new `resolveActiveTenantId` call, since the tracker's tenant is already established.
- CAS PDF import routes (L867, L1137, L6582): restrict PAN auto-try to `getEntities(undefined, tenantId)` instead of `getEntities(visibleUserIds)`. Users whose PAN is registered under a different entity in a different tenant will no longer have their CAS PDF auto-unlocked — acceptable trade-off for correct isolation.

**Expected risk:** Medium-High for `mf-decision-engine` and `mf-data/bulk-refresh` (complex internal data pipelines). Low-Medium for the remaining market/analytics routes.

**How to test:** Verify that `GET /api/market/earnings` only returns earnings for tickers present in Tenant A's portfolios and watchlist. Verify `GET /api/ai-insights` returns only insights generated for the active tenant. Verify `POST /api/mf-data/bulk-refresh` does not refresh MF data for another tenant's funds.

**Rollback risk:** High for `mf-decision-engine` — this is a long-running, complex scoring pipeline. A tenantId scoping error could cause it to run against an empty fund set and return misleading results. Recommend testing with a known portfolio state before and after.

---

## Routes Explicitly Not to Touch in Phase 6B

| Route | Reason |
|---|---|
| `GET /api/portfolios/:id` (L693 entity enrichment) | Portfolio already tenant-verified; entity is display name only |
| `GET /api/portfolios/:id/summary` (L754 entity enrichment) | Same |
| `GET /api/snapshots/:id/performance` (L1536 market lookup) | Market field is cosmetic; snapshot has no tenant check at all (separate risk) |
| `GET /api/companies/bulk-metrics` (L1895, 1918, 1933) | companies is a global reference table — no tenant scoping needed |
| All Phase 5 routes | Already converted |
| All Phase 6A routes | Already converted |

---

## RLS Pre-Conditions Checklist

Before activating RLS, all of the following must be true:

| Condition | Phase | Status |
|---|---|---|
| All tenant-scoped list routes use tenantId filter | Phase 6B-1 through 6B-4 | Not yet |
| All mutating routes stamp tenantId on new records | Phase 5 (most) + Phase 6B-3 (PI/PE bulk-create) | Partial |
| All ownership checks use assertRecordBelongsToTenant (not userId list) | Phase 5 + Phase 6A + Phase 6B-2 | Partial |
| Zero records with tenantId = null in all tenant-scoped tables | Phase 3 backfill | Verify with SQL count before enabling |
| Session-level tenant variable set before every DB query | Requires new middleware (Phase 7) | Not yet |

---

## Open Concerns

1. **`getSnapshotsByTenantId` JOIN performance**: The snapshots table can be large. The JOIN through portfolios adds overhead. Consider whether an index on `portfolio_snapshots.portfolio_id` exists. If not, add one before enabling this path.

2. **`mf-decision-engine` complexity**: `buildMfFundInputs` is a server-side function with its own data fetching logic. If it internally calls `getPortfolios` or `getMfPortfolioSnapshots` by userId, those paths also need converting. This function should be audited separately during Phase 6B-4.

3. **Themes CRUD (POST/PUT/DELETE /api/themes)**: The GET is in this plan, but the POST/PUT/DELETE routes for themes may also lack `tenantId` stamping on creation. Should be audited during Phase 6B-1 alongside the GET conversion.

4. **Goals / rebalance-targets CRUD**: Same as themes — the `POST /api/goals` currently uses `{ ...req.body, userId }` without `tenantId`. The new record will have `tenantId = null`, making it visible cross-tenant via the null safety net. These POST routes need `tenantId` stamping added alongside the GET conversion.

5. **Simulation portfolios CRUD**: `POST /api/simulations` creates with `userId` only — same `tenantId` gap as goals/themes/rebalance-targets.

6. **AI Insights generation** (`POST /api/ai-insights/generate`): Not in scope of this plan (no `getVisibleUserIds` call) but the generated insight must be stamped with the active `tenantId`. Needs a separate check.

7. **The `getVisibleUserIds` helper itself** (L319): Once all call sites are converted, this function becomes dead code. It should be removed in a final cleanup pass — but only after all sites are confirmed converted.

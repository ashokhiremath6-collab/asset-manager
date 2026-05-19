# Tenant-ID NOT NULL Readiness Audit

**Date:** 2026-05-19  
**Auditor:** Post-Phase-6B-5 automated verification  
**Scope:** Read-only audit. No code changes, no migrations, no schema changes, no RLS.

---

## Executive Summary

| Dimension | Result |
|---|---|
| Null `tenant_id` rows across all 28 tenant tables | **0 — all tables clean** |
| Phase 6B-5 blockers resolved | **✅ All 8 target routes fixed** |
| Tables safe to make NOT NULL now | **22 of 28** |
| Tables that must remain nullable | **6 of 28** (3 unguarded write paths; 3 by design) |
| RLS-ready | **No — Phase 7 prerequisite work still pending** |

**Conclusion:** It is safe to proceed with a `tenant_id NOT NULL` migration for 22 tenant-owned tables. Six tables must remain nullable and are documented below with specific reasons.

---

## 1. Null Row Count — All 28 Tables

> SQL: `COUNT(*) FILTER (WHERE tenant_id IS NULL)` across all 28 tenant tables.

| Table | Total Rows | Null tenant_id | Safe? |
|---|---:|---:|---|
| `ai_insights` | 0 | 0 | ✅ |
| `audit_events` | 0 | 0 | ⚠️ (write path gap — see §4) |
| `audit_logs` | 0 | 0 | ⚠️ (by-design nullable — see §4) |
| `catalysts` | 0 | 0 | ⚠️ (write path gap — see §4) |
| `debt_funds` | 6 | 0 | ✅ |
| `decisions` | 0 | 0 | ✅ |
| `entities` | 0 | 0 | ✅ |
| `fixed_income_holdings` | 1 | 0 | ✅ |
| `goals` | 0 | 0 | ✅ |
| `insurance_policies` | 1 | 0 | ✅ |
| `manual_portfolios` | 0 | 0 | ✅ |
| `mf_performance_trackers` | 0 | 0 | ✅ |
| `mf_portfolio_snapshots` | 0 | 0 | ✅ |
| `mutual_fund_data` | 15 | 0 | ⚠️ (hybrid/global — see §4) |
| `notes` | 0 | 0 | ✅ |
| `peers` | 15 | 0 | ⚠️ (write path gap — see §4) |
| `portfolios` | 3 | 0 | ✅ |
| `private_equity_funds` | 0 | 0 | ✅ |
| `private_investments` | 0 | 0 | ✅ |
| `rebalance_targets` | 0 | 0 | ✅ |
| `researched_equities` | 0 | 0 | ✅ |
| `simulation_portfolios` | 0 | 0 | ✅ |
| `tenant_invitations` | 0 | 0 | ✅ |
| `tenant_members` | 4 | 0 | ✅ |
| `tenant_settings` | 1 | 0 | ✅ |
| `themes` | 0 | 0 | ✅ |
| `triggers` | 0 | 0 | ⚠️ (write path gap — see §4) |
| `watchlist` | 0 | 0 | ✅ |

**All 28 tables have zero null `tenant_id` rows.** The NOT NULL migration will not fail on constraint violations for any table that passes the write-path check.

---

## 2. Write-Path Verification

### 2.1 — Phase 6B-5 Target Routes (4 confirm/import routes)

All 4 routes now have `resolveActiveTenantId` + `checkTenantRole("analyst")` and stamp `tenantId` on every row they create.

| Route | Auth Guard | tenantId Stamp | Tables Written |
|---|---|---|---|
| `POST /api/snapshots/confirm` | ✅ | ✅ | `portfolios` |
| `POST /api/snapshots/confirm-wealth-register` | ✅ | ✅ | `portfolios` |
| `POST /api/mutual-funds/bulk-confirm` | ✅ | ✅ | `portfolios` |
| `POST /api/cas/import` | ✅ | ✅ | `portfolios`, `debt_funds`, `fixed_income_holdings`, `insurance_policies` |

All 6 `createPortfolio` calls across the codebase stamp `tenantId` ✅.

### 2.2 — Primary Tenant-Owned Tables

| Route | Auth Guard | tenantId Stamp | Table |
|---|---|---|---|
| `POST /api/portfolios` | ✅ | ✅ | `portfolios` |
| `POST /api/entities` | resolves tenant ✅, no role check | ✅ | `entities` |
| `POST /api/watchlist` | ✅ | ✅ | `watchlist` |
| `POST /api/themes` | resolves tenant ✅, no role check | ✅ | `themes` |
| `POST /api/goals` | ✅ | ✅ | `goals` |
| `POST /api/rebalance-targets` | ✅ | ✅ | `rebalance_targets` |
| `POST /api/decisions` | ✅ | ✅ | `decisions` |

> **Note:** `POST /api/entities` and `POST /api/themes` resolve the active tenant (ensuring tenantId is stamped) but do not check the `analyst` minimum role. This is a role-only gap and does not affect NOT NULL readiness — tenantId is always written. Role check hardening is a Phase 6B-6 item.

### 2.3 — Supplementary Tenant Tables

| Route | Auth Guard | tenantId Stamp | Table |
|---|---|---|---|
| `POST /api/companies/:id/notes` | ✅ | ✅ | `notes` |
| `POST /api/private-investments` | ✅ | ✅ | `private_investments` |
| `POST /api/private-equity` | ✅ | ✅ | `private_equity_funds` |
| `POST /api/private-equity/bulk-create` | ✅ | ✅ | `private_equity_funds` |
| `POST /api/private-equity/import` | ✅ (inline, via resolveActiveTenantId within handler) | ✅ (L4964: `createPrivateEquityFund({...tenantId})`) | `private_equity_funds` |
| `POST /api/simulations` | ✅ | ✅ | `simulation_portfolios` |
| `POST /api/debt-funds` | ✅ | ✅ | `debt_funds` |
| `POST /api/insurance-policies` | ✅ | ✅ | `insurance_policies` |
| `POST /api/fixed-income` | ✅ | ✅ | `fixed_income_holdings` |
| `POST /api/manual-portfolios` | ✅ | ✅ | `manual_portfolios` |
| `POST /api/mf-performance-trackers` | ✅ | ✅ | `mf_performance_trackers` |
| `POST /api/mf-snapshots` | ✅ | ✅ | `mf_portfolio_snapshots` |
| `POST /api/equity/research-add` | ✅ | ✅ | `researched_equities` |
| `POST /api/ai-insights/generate` | ✅ | ✅ | `ai_insights` |

---

## 3. Update/Delete Guard Verification (Phase 6B-5 Fixes)

All four routes now enforce the full ownership pattern.

| Route | resolveActiveTenantId | checkTenantRole | assertRecordBelongsToTenant |
|---|---|---|---|
| `PUT /api/goals/:id` (L6381) | ✅ | ✅ analyst | ✅ |
| `DELETE /api/goals/:id` (L6395) | ✅ | ✅ analyst | ✅ |
| `PUT /api/rebalance-targets/:id` (L6420) | ✅ | ✅ analyst | ✅ |
| `DELETE /api/rebalance-targets/:id` (L6433) | ✅ | ✅ analyst | ✅ |

Cross-tenant IDs return **404** (no data leakage). Viewer role returns **403**.

---

## 4. Table-by-Table NOT NULL Recommendation

### Group A — Make NOT NULL Now (22 tables)

All have 0 null rows and all write paths stamp `tenantId`.

| Table | Reason |
|---|---|
| `portfolios` | Core tenant boundary table; all 6 create paths stamped |
| `entities` | All create paths stamped; 0 null rows |
| `watchlist` | Fully guarded create route |
| `themes` | tenantId stamped on create (role check is separate concern) |
| `goals` | Fully guarded; audit events include tenantId |
| `rebalance_targets` | Fully guarded; ownership check on update/delete |
| `notes` | Fully guarded |
| `decisions` | Fully guarded |
| `debt_funds` | Stamped on POST and cas/import |
| `fixed_income_holdings` | Stamped on POST and cas/import |
| `insurance_policies` | Stamped on POST and cas/import |
| `manual_portfolios` | Fully guarded |
| `private_investments` | Fully guarded |
| `private_equity_funds` | All 3 PE create paths stamp tenantId (including /import at L4964) |
| `simulation_portfolios` | Fully guarded |
| `mf_performance_trackers` | Fully guarded |
| `mf_portfolio_snapshots` | Fully guarded |
| `researched_equities` | Fully guarded via equity/research-add |
| `ai_insights` | Route stamps tenantId; currently 0 rows |
| `tenant_invitations` | Tenant-management table; always scoped to a tenant |
| `tenant_members` | Tenant-management table; always scoped to a tenant |
| `tenant_settings` | Tenant-management table; always scoped to a tenant |

### Group B — Keep Nullable: Unguarded Write Paths (3 tables)

These tables have 0 null rows today, but a create route exists that does not resolve the active tenant or stamp `tenantId`. Making these NOT NULL now would break those routes.

| Table | Problem Route | Issue |
|---|---|---|
| `catalysts` | `POST /api/companies/:id/catalysts` (L2083) | No `resolveActiveTenantId`, no tenantId stamp on `createCatalyst` call |
| `triggers` | `POST /api/companies/:id/triggers` (L2104) | No `resolveActiveTenantId`, no tenantId stamp on `createTrigger` call |
| `peers` | `POST /api/companies/:id/peers` (L2415) | No auth guard; `createPeer` is called without tenantId argument |

**Fix required before making NOT NULL:** Add `resolveActiveTenantId` at the top of each route and pass `tenantId` to the storage create call. These are simple, low-risk changes (same pattern as Phase 6B-5).

### Group C — Keep Nullable: By Design (3 tables)

| Table | Reason | Recommendation |
|---|---|---|
| `mutual_fund_data` | Hybrid global-cache + tenant-specific table. `upsertMutualFundData` is called from background bulk-metrics jobs, `mf/research-add` (no auth guard), and internal enrichment flows — none of which carry tenant context. tenantId here is an optional scoping dimension, not a mandatory ownership field. | Redesign as true tenant table (separate global cache vs. tenant-specific overlay) before enforcing NOT NULL. Defer to Phase 7. |
| `audit_events` | `POST /api/audit-events` (L6452) creates events from `req.body` with no tenantId stamp. Internal callers (goals, rebalance routes) correctly pass tenantId, but the direct API path does not. | Fix the direct API route to require tenant context, then make NOT NULL. Phase 6B-6. |
| `audit_logs` | Schema explicitly uses `.references(() => tenants.id, { onDelete: "set null" })`. This is intentional — audit logs must survive tenant deletion. | Keep nullable permanently by design. Do not make NOT NULL. |

---

## 5. Bulk-Metrics — NOT NULL Impact Assessment

Three `getVisibleUserIds` call-sites remain in `server/routes.ts`:

| Line | Context |
|---|---|
| L320 | Function definition — reads calling user's userId and returns visible userId list |
| L1920 | Background refresh triggered on portfolio metrics endpoint |
| L1943 | Background refresh triggered on portfolio metrics endpoint |
| L1958 | Batch portfolio metrics aggregation |

**Impact on NOT NULL readiness: None.**

`getVisibleUserIds` is a read-only aggregation helper — it fetches data from existing rows but does not create any tenant-owned rows. It does not call any insert/upsert/create storage methods. The user-ID-based visibility model it implements is parallel to, and independent of, the tenant-ID ownership model. Making `tenant_id` NOT NULL on any table will not affect bulk-metrics operation.

No refactoring is required or recommended in this phase.

---

## 6. Remaining Blockers Summary

| Blocker | Tables Affected | Effort | Phase |
|---|---|---|---|
| Add `resolveActiveTenantId` + tenantId stamp to `POST /api/companies/:id/catalysts` | `catalysts` | ~10 lines | 6B-6 |
| Add `resolveActiveTenantId` + tenantId stamp to `POST /api/companies/:id/triggers` | `triggers` | ~10 lines | 6B-6 |
| Add `resolveActiveTenantId` + tenantId stamp to `POST /api/companies/:id/peers` | `peers` | ~10 lines | 6B-6 |
| Fix `POST /api/audit-events` to stamp tenantId | `audit_events` | ~5 lines | 6B-6 |
| Add role check to `POST /api/entities` and `POST /api/themes` | none (tenantId already stamped) | ~2 lines each | 6B-6 |
| Redesign `mutual_fund_data` global-cache vs. tenant overlay | `mutual_fund_data` | Medium | Phase 7+ |
| `audit_logs` onDelete: "set null" — keep nullable by design | `audit_logs` | N/A | Never |

---

## 7. Recommended Migration Plan

### Phase 6B-6 (before migration)
Fix the 3 unguarded write paths and the audit-events tenantId gap:
1. `POST /api/companies/:id/catalysts` — add `resolveActiveTenantId`, pass `tenantId` to `createCatalyst`
2. `POST /api/companies/:id/triggers` — same
3. `POST /api/companies/:id/peers` — same
4. `POST /api/audit-events` — add tenant resolution, stamp tenantId

### Migration — `tenant_id NOT NULL` (22 tables)

Safe to run immediately after Phase 6B-6 (catalysts/triggers/peers/audit-events fixes) and audit-events fix. The 22 Group A tables can be migrated now even before 6B-6, since their write paths are clean.

```sql
-- Group A: 22 tables — safe now
ALTER TABLE portfolios              ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE entities                ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE watchlist               ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE themes                  ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE goals                   ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE rebalance_targets       ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE notes                   ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE decisions               ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE debt_funds              ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE fixed_income_holdings   ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE insurance_policies      ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE manual_portfolios       ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE private_investments     ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE private_equity_funds    ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE simulation_portfolios   ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE mf_performance_trackers ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE mf_portfolio_snapshots  ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE researched_equities     ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE ai_insights             ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE tenant_invitations      ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE tenant_members          ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE tenant_settings         ALTER COLUMN tenant_id SET NOT NULL;

-- Group B: after Phase 6B-6 write-path fixes
ALTER TABLE catalysts               ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE triggers                ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE peers                   ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE audit_events            ALTER COLUMN tenant_id SET NOT NULL;

-- Group C: keep nullable
-- mutual_fund_data  — defer to Phase 7
-- audit_logs        — keep nullable permanently (onDelete: set null by design)
```

> **Do not run any of the above SQL statements as part of this audit.** This block is documentation only.

---

## 8. Confirmations

| Item | Status |
|---|---|
| No code was changed | ✅ |
| No migrations were run | ✅ |
| tenant_id remains nullable on all tables | ✅ |
| RLS was not enabled | ✅ |
| null tenantId passthrough in `assertRecordBelongsToTenant` unchanged | ✅ |
| bulk-metrics not refactored | ✅ |
| No UI changes | ✅ |

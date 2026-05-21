# SIF Research Module — Product & Technical Plan

**Status:** Plan only. No code or schema has been changed by this document.
**Date:** 2026-05-20
**Scope:** Add a research module for SEBI Specialised Investment Funds (SIFs) so users can answer "Should I invest in this SIF compared with mutual funds, PMS, AIFs, ETFs or direct equity?"
**Constraints honoured:** The 15 Multi-Tenant Architecture Rules in `replit.md`. No existing routes, schemas, or RLS policies are modified.

---

## 0. What a SIF is, and why it needs its own module

SEBI's Specialised Investment Fund category sits between mutual funds and PMS/AIFs. SIFs can run strategies that mutual funds cannot — meaningful derivative exposure, short positions, concentrated bets, interval liquidity — at minimum ticket sizes well above mutual funds (typically ₹10 lakh+) but below PMS (₹50 lakh) and AIFs (₹1 cr).

They are not interchangeable with any existing product class in the app. They need:
- their own master/reference dataset (different disclosures, different liquidity regime),
- their own scoring (strategy clarity + derivative-risk literacy matter far more than for vanilla MFs),
- their own decision memo (the "should I prefer this over an MF / PMS / AIF / ETF / cash?" question is the whole point),
- a portfolio-fit check that's stricter (concentration + overlap + tax wrapper interactions).

The module will reuse as much of the existing MF-research engine, PMS-comparison logic, and decision-memo UI patterns as possible (Section 1) — without refactoring existing modules per the standing rules.

---

## 1. Reuse audit — what we will share vs. add

| Concern | Existing module | SIF reuse plan |
|---|---|---|
| 0–5 composite score with weighted factors | `mf-decision-engine` (11-factor MF score) | **Reuse the scoring framework shape and the 0–5 normalisation** so SIF scores are visually comparable to MF scores. SIF gets its own 11-factor set with different weights (Section 4). Implemented as a new file `server/sif-scoring.ts` — does not touch MF code. |
| Benchmark/return normalisation | `mf-data.ts` (`calculateMfPerformance`, `calculateBenchmarkReturns`) | **Reuse helpers as utilities** when SIF discloses a recognisable benchmark. Where SIF benchmarks are non-standard (long-short, vol-target), fall back to absolute-return + max-drawdown view. |
| Peer comparison UI | MF dossier / PMS dossier | **Reuse the side-by-side table component pattern** but populate with a new SIF-vs-alternatives data shape. |
| Decision memo | `decisions` table + decisions UI | **Reuse the existing `decisions` table** (already tenant-scoped, RLS enabled). The SIF memo writes a row keyed by `companyId = sifMasterId`, `decisionType = "SIF"`. No new table needed for the memo itself. |
| Holdings tracking once invested | `private_investments` (close-ended SIF tranches) or `mutual_fund_data` (open-ended SIF) | **Hybrid:** open-ended SIFs land in a new tenant-owned `sif_holdings` table (Section 3). Close-ended SIFs could optionally also surface in the PE tracker — decision deferred to Phase 3 (see Open Questions). |
| Portfolio-fit / X-Ray | `Portfolio X-Ray` aggregator | **Extend in Phase 6 only** — feed SIF holdings into the existing X-Ray sector/concentration aggregator via the same adapter pattern. No refactor of X-Ray. |
| Risk flags | MF "guardrails" in `mf-decision-engine` | **New SIF-specific catalog** (Section 5) — the MF flags don't cover derivatives/short exposure / illiquid lock-in. |
| Ingestion of factsheets | `screenshot-parser.ts` (GPT-4o vision), Excel/PDF parsers | **Reuse the parsers** when an admin uploads a SIF factsheet PDF. No parser changes. |

Net: no existing file is modified by Phase 2–7. All new SIF code lives in new files (`server/sif-master.ts`, `server/sif-scoring.ts`, `server/sif-compare.ts`, `client/src/pages/SIFResearch.tsx`, …).

---

## 2. Global / public SIF data model

All tables below are **global reference data**. No `tenant_id`. Reads open to all logged-in users. Writes require `checkSystemAdmin`.

### 2.1 `sif_master` — one row per SIF
| Column | Type | Notes |
|---|---|---|
| `id` | varchar PK | `gen_random_uuid()` |
| `amc` | text NOT NULL | "ICICI Prudential Specialised Investment Fund" |
| `name` | text NOT NULL | full scheme name |
| `short_name` | text | display label |
| `sebi_category` | text | SEBI's official SIF sub-category once published |
| `strategy_type` | text | e.g. `long_short_equity`, `event_driven`, `equity_arbitrage`, `derivatives_overlay`, `concentrated_value`, `multi_asset_macro` |
| `structure` | text | `open_ended` / `close_ended` / `interval` |
| `interval_window_days` | integer | for interval funds (e.g. 30, 90) |
| `min_investment_inr` | real | typically ₹10 lakh+ |
| `min_top_up_inr` | real | |
| `benchmark` | text | may be non-standard |
| `launch_date` | text (YYYY-MM-DD) | |
| `expense_ratio_pct` | real | TER |
| `performance_fee_terms` | text | hurdle, high-water mark, share, e.g. "20% above 8% hurdle, HWM" |
| `exit_load` | text | structure-specific |
| `lock_in_months` | integer | for close-ended/interval |
| `derivative_gross_limit_pct` | real | SEBI cap on derivative gross exposure |
| `short_exposure_limit_pct` | real | |
| `unhedged_short_limit_pct` | real | |
| `single_issuer_limit_pct` | real | concentration ceiling |
| `sector_limit_pct` | real | |
| `factsheet_url` | text | public factsheet |
| `sid_url` | text | scheme information document |
| `kim_url` | text | key information memorandum |
| `monthly_disclosure_url_template` | text | placeholder e.g. `…/{yyyymm}.pdf` |
| `aum_inr_cr` | real | latest AUM disclosure |
| `aum_as_of` | text | |
| `created_at` / `updated_at` | timestamp | |

### 2.2 `sif_nav_history`
| Column | Type | Notes |
|---|---|---|
| `id` | varchar PK | |
| `sif_id` | varchar FK → `sif_master.id` | |
| `as_of_date` | text | |
| `nav` | real | |
| `source` | text | `factsheet`, `amc_portal`, `admin_upload` |

`UNIQUE (sif_id, as_of_date)`.

### 2.3 `sif_holdings_disclosure`
Per-month or per-quarter disclosed portfolio holdings (where the AMC discloses them). Mirrors the structure used for MF holdings.
| Column | Type | Notes |
|---|---|---|
| `id` | varchar PK | |
| `sif_id` | varchar FK | |
| `as_of_date` | text | |
| `instrument_name` | text | |
| `isin` | text | |
| `instrument_type` | text | `equity`, `equity_short`, `index_future`, `index_option`, `stock_future`, `stock_option`, `bond`, `cash` |
| `weight_pct` | real | sign-aware (negative for shorts) |
| `notional_pct` | real | gross notional including derivatives |
| `source` | text | |

### 2.4 `sif_disclosure_event`
Material announcements: strategy change, manager change, fee revision, suspension, redemption window changes.
| Column | Type | Notes |
|---|---|---|
| `id` | varchar PK | |
| `sif_id` | varchar FK | |
| `event_date` | text | |
| `event_type` | text | enum |
| `summary` | text | |
| `source_url` | text | |

### 2.5 `sif_manager_history`
Mirrors `mf_manager_history`. Global reference.

### 2.6 Ingestion path (no code, just spec)
- Admin uploads a SIF factsheet PDF → `screenshot-parser.ts` (GPT-4o vision) extracts AUM/NAV/holdings/fees → admin reviews → `POST /api/sif/admin/master` upserts. All ingestion routes are admin-only.

---

## 3. Tenant-owned SIF data model

All tables below carry `tenant_id`. Reads filter by active tenant. Writes go through `resolveActiveTenantId` + `checkTenantRole`. PATCH/DELETE call `assertRecordBelongsToTenant`.

### 3.1 `tenant_sif_research`
The tenant's structured research notes on a SIF — equivalent to `notes` for companies.
| Column | Type | Notes |
|---|---|---|
| `id` | varchar PK | |
| `tenant_id` | varchar FK → `tenants.id` NOT NULL | |
| `sif_id` | varchar FK → `sif_master.id` NOT NULL | |
| `user_id` | varchar | author |
| `thesis` | text | |
| `bull_case` | text | |
| `base_case` | text | |
| `bear_case` | text | |
| `risks_json` | jsonb | string[] |
| `updated_at` | timestamp | |

Index: `(tenant_id)`, `(tenant_id, sif_id)`. RLS deferred.

### 3.2 `tenant_sif_decision`
Status of the tenant's current decision on this SIF. One active row per `(tenant_id, sif_id)` plus history.
| Column | Type | Notes |
|---|---|---|
| `id` | varchar PK | |
| `tenant_id` | varchar FK NOT NULL | |
| `sif_id` | varchar FK NOT NULL | |
| `user_id` | varchar | author |
| `status` | text | `invest` / `watch` / `avoid` / `invested` / `exited` |
| `decided_at` | timestamp | |
| `rationale` | text | |
| `confidence` | integer 1–5 | |
| `target_allocation_pct` | real | of tenant portfolio |
| `review_date` | text | next scheduled review |
| `superseded_by` | varchar | self-FK to next decision row |
| `created_at` | timestamp | |

### 3.3 `tenant_sif_holding`
Once a tenant invests, track the position.
| Column | Type | Notes |
|---|---|---|
| `id` | varchar PK | |
| `tenant_id` | varchar FK NOT NULL | |
| `sif_id` | varchar FK NOT NULL | |
| `user_id` | varchar | |
| `entity_id` | varchar FK → entities | which family/account holds it |
| `subscription_date` | text | |
| `units` | real | |
| `subscribed_amount_inr` | real | |
| `current_nav` | real | denormalised for speed |
| `current_value_inr` | real | |
| `lock_in_end_date` | text | for close-ended |
| `next_redemption_window` | text | for interval |
| `notes` | text | |
| `created_at` / `updated_at` | timestamp | |

### 3.4 `tenant_sif_checklist`
Due-diligence checklist items — one row per (tenant, sif, item).
| Column | Type | Notes |
|---|---|---|
| `id` | varchar PK | |
| `tenant_id` | varchar FK NOT NULL | |
| `sif_id` | varchar FK NOT NULL | |
| `item_key` | text | enum: `read_sid`, `confirmed_min_ticket`, `tax_understood`, `liquidity_understood`, `strategy_understood`, `manager_pedigree`, `compared_alternatives`, `sized_appropriately`, `risk_disclosed`, `family_signoff` |
| `status` | text | `pending` / `done` / `na` |
| `notes` | text | |
| `updated_at` | timestamp | |

`UNIQUE (tenant_id, sif_id, item_key)`.

### 3.5 `tenant_sif_comparison_note`
Free-form tenant notes on how this SIF compares to a specific alternative.
| Column | Type | Notes |
|---|---|---|
| `id` | varchar PK | |
| `tenant_id` | varchar FK NOT NULL | |
| `sif_id` | varchar FK NOT NULL | |
| `alternative_type` | text | `mf` / `pms` / `aif` / `etf` / `equity` / `cash` |
| `alternative_id` | varchar | nullable, FK varies by type |
| `note` | text | |
| `verdict` | text | `sif_better` / `alternative_better` / `equal` |
| `updated_at` | timestamp | |

### 3.6 `tenant_sif_risk_flag`
Snapshot of which of the 10 SIF risk flags (Section 5) are currently active for the tenant's view of this SIF, plus tenant override notes.
| Column | Type | Notes |
|---|---|---|
| `id` | varchar PK | |
| `tenant_id` | varchar FK NOT NULL | |
| `sif_id` | varchar FK NOT NULL | |
| `flag_key` | text | enum (Section 5) |
| `severity` | text | `info` / `warn` / `block` |
| `auto_triggered` | boolean | true if the rule fired, false if tenant added manually |
| `tenant_acknowledged` | boolean | |
| `tenant_note` | text | |
| `updated_at` | timestamp | |

`UNIQUE (tenant_id, sif_id, flag_key)`.

### 3.7 Cross-cutting
- `tenant_id` is set server-side in every insert — never read from `req.body`.
- All reads filter by `tenant_id` resolved through `resolveActiveTenantId`.
- All PATCH/DELETE first fetch the row, call `assertRecordBelongsToTenant`, then proceed.
- Viewer role can read all tenant SIF rows but cannot write.
- Decision memos themselves are written to the existing `decisions` table (Section 1 reuse).

---

## 4. SIF scoring framework (0–5 composite)

Same shape as the MF 11-factor score so the two are visually comparable.

| # | Factor | Weight | Inputs | Scoring rule (0–5) |
|---|---|---:|---|---|
| 1 | Strategy clarity | 12% | SID language quality, factsheet specificity, derivative-strategy disclosure depth | 5 if explicit playbook + named risk limits; 0 if "discretionary multi-asset" with no specifics |
| 2 | AMC quality | 10% | parent AMC AUM, MF track record, governance flags from existing MF data | 5 for top-quartile AMCs by AUM with no SEBI penalties; 0 for new AMCs or sanctioned ones |
| 3 | Risk control | 12% | observed max drawdown vs. category, VaR if disclosed, derivative gross %, single-issuer cap | 5 if drawdown < 60% of benchmark and derivative usage hedging-only; 0 if uncapped unhedged shorts |
| 4 | Liquidity | 8% | structure (open vs interval vs close), lock-in months, expected exit window | 5 open-ended T+2; 0 close-ended >36-month lock-in |
| 5 | Cost | 8% | TER + performance fee normalised to 5-yr expected hurdle | 5 if TER ≤1.5% and perf fee with HWM+hurdle; 0 if TER >2.5% with low/no hurdle |
| 6 | Transparency | 8% | frequency of disclosure, holdings detail (full vs top-10), derivative gross/net split | 5 monthly full disclosure; 0 only annual top-10 |
| 7 | Track record | 10% | months since launch + actual delivered alpha vs benchmark / cash | 5 if ≥36 months and rolling-1yr alpha consistently positive; 0 if <12 months |
| 8 | Benchmark suitability | 6% | benchmark relevance, alpha attribution clarity | 5 if standard SEBI-recognised benchmark + clear attribution; 0 if absolute-return claim with no benchmark |
| 9 | Portfolio fit | 8% | computed at request time against the tenant's current portfolio (Section 6) | tenant-specific |
| 10 | Downside risk | 10% | observed downside deviation, Sortino, stress-test vs 2008/2020 simulated | 5 if Sortino > category 75th percentile; 0 if catastrophic stress loss > 60% |
| 11 | Alternative attractiveness | 8% | implicit ranking from comparison engine (Section 6) | 5 if dominates all alternatives on >2 dimensions; 0 if dominated by any alternative |

**Weights sum to 100%.** Final composite is `Σ (factor_score × weight)` → mapped to 0–5 (already on that scale).

**Regime adjustment** (mirrors MF engine): apply a small ±0.3 tilt based on the current market regime (high-vol, low-vol, falling-rates, rising-rates) to factors 3, 10, 11. Same regime detector as the MF engine.

**Output shape (per request):**
```ts
{
  sifId, sifName, composite: 3.4,
  factors: [ { key, label, score, weight, contribution, evidence: string[] } ],
  bandLabel: "Above average" | "Average" | "Below" | "Avoid",
  computedAt
}
```

Persisted? No — recompute on read (like the MF score). Tenant view is read-only.

---

## 5. SIF risk-flag catalog

| Key | Label | Trigger rule | Default severity |
|---|---|---|---|
| `complex_derivative_strategy` | Complex derivative strategy | `strategy_type` ∈ {`derivatives_overlay`, `long_short_equity`} AND `derivative_gross_limit_pct ≥ 100` | warn |
| `high_short_exposure` | High unhedged short exposure | `unhedged_short_limit_pct > 25` | warn |
| `limited_track_record` | Limited track record | months since `launch_date < 24` | warn |
| `unclear_benchmark` | Unclear or absolute-return benchmark | `benchmark` is null or matches /^abs/i | info |
| `low_liquidity` | Low liquidity | `structure = 'close_ended'` AND `lock_in_months ≥ 36` | warn |
| `high_fees` | High fees | `expense_ratio_pct > 2.0` OR perf fee with no hurdle / no HWM | warn |
| `concentration_risk` | Concentration risk | `single_issuer_limit_pct > 15` OR top-10 holdings sum > 60% | warn |
| `portfolio_overlap` | Overlap with existing tenant portfolio | overlap > 30% of SIF holdings already in tenant portfolio | warn |
| `tax_uncertainty` | Tax treatment unclear | `strategy_type ∈ {long_short_equity, derivatives_overlay}` AND no clear tax memo in SID | info |
| `allocation_misfit` | Poor fit with current allocation | tenant target allocation (from `rebalance_targets`) leaves no room without breaching another bucket | warn |

Severity escalation: `info` is shown, `warn` is yellow-banner, `block` (set by tenant manually) requires explicit override in the decision memo.

Each tenant view of a SIF gets a per-flag row in `tenant_sif_risk_flag` (Section 3.6) so tenants can acknowledge or override. Auto-triggered flags are recomputed on every read; tenant manual flags persist.

---

## 6. Comparison engine

For a given SIF, compare against the tenant's **best-in-class option** within each alternative class.

| Alternative class | Source | Best-in-class definition |
|---|---|---|
| Mutual fund | `mutual_fund_data` (top-ranked in same broad category, e.g. flexicap, multi-asset) | Top MF score (existing MF engine) in matching category |
| PMS | `pms_industry_schemes` | Top-scored PMS in matching strategy |
| AIF | (no table yet — out of scope, see Open Q4) | Placeholder column with manual entry |
| ETF | `companies` filtered to ETFs in matching theme | Lowest TER ETF in matching benchmark |
| Direct equity basket | tenant's own top-10 holdings | Computed as a synthetic "concentrated equity" basket |
| Cash | constant 7% INR FD assumption | n/a |

### Comparison dimensions (rows in the side-by-side table)
1. Minimum investment
2. Liquidity / exit window
3. Expected gross return (3-yr CAGR or simulated)
4. Expected drawdown (worst observed or stress-simulated)
5. Fees (all-in, post-perf-fee, post-tax)
6. Tax treatment
7. Concentration & manager risk
8. Strategy clarity
9. Composite score (SIF 0–5 vs. MF 0–5 etc. — same scale)
10. Verdict (per row: SIF wins / Alt wins / Equal)

### Output shape
```ts
{
  sifId,
  alternatives: [
    { kind: 'mf', refId, refName, score, rows: [{ dim, sifValue, altValue, verdict }] },
    …
  ],
  overallVerdict: 'sif_preferred' | 'alternative_preferred' | 'mixed',
  rationale: string[]
}
```

Implemented in `server/sif-compare.ts`. Reuses MF score helper and PMS aggregator as read-only utilities.

---

## 7. Portfolio-fit engine

For the active tenant, given a candidate SIF, compute:
1. **Sector overlap** — % of SIF disclosed equity holdings that are already in tenant's direct-equity or top MF holdings (uses existing X-Ray aggregator as a read-only data source).
2. **Concentration impact** — what does adding the target allocation do to the tenant's largest sector / single-issuer exposure?
3. **Allocation drift** — does adding this SIF push any `rebalance_targets` bucket out of band?
4. **Downside contribution** — simulated marginal drawdown if SIF is added at target allocation, using historical NAV + tenant portfolio NAV (where available).
5. **Tax wrapper interaction** — flag if SIF's tax treatment conflicts with the tenant's currently dominant tax wrapper (e.g. tenant runs in HUF for equity LTCG, SIF taxed as non-equity).

Output drives the `portfolio_fit` factor of the score and the "Allocation impact" panel of the detail page (Section 8.4).

Implemented in `server/sif-portfolio-fit.ts`. Tenant-scoped: every call resolves `tenantId` server-side.

---

## 8. UI screens (7)

All under a new top-level nav entry "**SIF Research**", placed next to MF/PMS/AIF in the sidebar. All pages call tenant-aware APIs; admin-only widgets (ingest factsheet, edit master) are hidden when `req.user.isSystemAdmin === false` (the hide-affordances task is Section 9 of the security model).

### 8.1 SIF research dashboard (`/sif`)
- List of all SIFs in `sif_master` (public read).
- Filter chips: strategy type, structure, AMC, min ticket.
- Each row: name, AMC, strategy, structure, min ticket, 1y return, **tenant decision badge** (invest/watch/avoid/invested/—), tenant target alloc.
- "Add new SIF" button visible only to system admin.

### 8.2 SIF detail page (`/sif/:id`)
Header: name, AMC, strategy chip, structure chip, min ticket, factsheet/SID links. Tabs below.

### 8.3 Strategy & risk tab
- Strategy narrative (from `sif_master`).
- Derivative / short / concentration limit cards.
- Active risk flags (Section 5) with severity colours and acknowledge buttons (tenant write).
- Disclosure events timeline.

### 8.4 Performance tab
- NAV chart from `sif_nav_history`.
- 6m/1y/3y/5y returns vs benchmark vs category MF (top-3 in matching MF category as comparison).
- Drawdown chart.
- Rolling Sortino, alpha, beta if computable.

### 8.5 Portfolio-fit tab (tenant-scoped)
- Sector overlap pie.
- Concentration impact card (before/after).
- Allocation drift table against tenant `rebalance_targets`.
- Simulated downside contribution.

### 8.6 Comparison tab
- Side-by-side table (Section 6).
- Per-row verdict badges.
- Overall verdict banner.

### 8.7 Decision memo tab (tenant-scoped)
- 10-item due-diligence checklist (Section 3.4) with status toggles.
- Composite SIF score + factor breakdown.
- Risk flags acknowledged status.
- Comparison summary.
- Portfolio-fit summary.
- Final decision form: status (`invest`/`watch`/`avoid`/`invested`), target alloc, confidence, review date, rationale text.
- "Save decision" → upserts `tenant_sif_decision` AND writes a row in the existing `decisions` table with `decisionType = "SIF"`.
- PDF export — reuses the existing client-side PDF report generator (optional, see Open Q3).

---

## 9. API route map

### Global / public reads (open to all logged-in users — same as existing `/api/companies` pattern)
| Method | Path | Notes |
|---|---|---|
| GET | `/api/sif` | list `sif_master` |
| GET | `/api/sif/:id` | single SIF |
| GET | `/api/sif/:id/nav-history` | from `sif_nav_history` |
| GET | `/api/sif/:id/holdings-disclosure` | latest from `sif_holdings_disclosure` |
| GET | `/api/sif/:id/disclosure-events` | |
| GET | `/api/sif/:id/manager-history` | |
| GET | `/api/sif/:id/score` | computed; honours tenant context for the `portfolio_fit` factor when a session is present, falls back to neutral 3.0 for that factor when anonymous-ish read |

### Global writes — `checkSystemAdmin`
| Method | Path | Guard |
|---|---|---|
| POST | `/api/sif/admin/master` | `checkSystemAdmin` |
| PATCH | `/api/sif/admin/master/:id` | `checkSystemAdmin` |
| DELETE | `/api/sif/admin/master/:id` | `checkSystemAdmin` |
| POST | `/api/sif/admin/master/bulk` | `checkSystemAdmin` |
| POST | `/api/sif/admin/:id/nav-history` | `checkSystemAdmin` |
| POST | `/api/sif/admin/:id/holdings-disclosure` | `checkSystemAdmin` |
| POST | `/api/sif/admin/:id/disclosure-event` | `checkSystemAdmin` |
| POST | `/api/sif/admin/:id/manager-history` | `checkSystemAdmin` |
| POST | `/api/sif/admin/ingest-factsheet` | `checkSystemAdmin`; uses screenshot-parser |

### Tenant-owned reads & writes — `resolveActiveTenantId` + `checkTenantRole`
| Method | Path | Min role | Notes |
|---|---|---|---|
| GET | `/api/sif/:id/research` | viewer | one row for active tenant |
| PUT | `/api/sif/:id/research` | analyst | upsert |
| GET | `/api/sif/:id/decision` | viewer | current decision row |
| GET | `/api/sif/:id/decision/history` | viewer | full history |
| POST | `/api/sif/:id/decision` | analyst | new decision; supersedes previous |
| GET | `/api/sif/:id/holding` | viewer | tenant's holding row(s) |
| POST | `/api/sif/:id/holding` | analyst | record subscription |
| PATCH | `/api/sif/:id/holding/:hid` | analyst | check ownership |
| DELETE | `/api/sif/:id/holding/:hid` | analyst | check ownership |
| GET | `/api/sif/:id/checklist` | viewer | 10 items |
| PATCH | `/api/sif/:id/checklist/:itemKey` | analyst | toggle status |
| GET | `/api/sif/:id/comparison-notes` | viewer | tenant freeform notes |
| POST | `/api/sif/:id/comparison-notes` | analyst | |
| PATCH | `/api/sif/:id/comparison-notes/:cid` | analyst | check ownership |
| DELETE | `/api/sif/:id/comparison-notes/:cid` | analyst | check ownership |
| GET | `/api/sif/:id/risk-flags` | viewer | auto + tenant overrides |
| PATCH | `/api/sif/:id/risk-flags/:flagKey` | analyst | acknowledge / override |
| GET | `/api/sif/:id/comparison` | viewer | comparison engine output |
| GET | `/api/sif/:id/portfolio-fit` | viewer | portfolio-fit engine output |

No route accepts `tenantId` from the body. All tenant routes resolve it via `resolveActiveTenantId`. All PATCH/DELETE on tenant rows fetch the row first and call `assertRecordBelongsToTenant`.

---

## 10. Security model — rule-by-rule mapping

| Rule | Applied to SIF module |
|---|---|
| 1. Tenant data has `tenant_id` | All 6 tenant_sif_* tables include `tenant_id NOT NULL FK → tenants.id`. |
| 2. `tenant_id` set server-side only | Every insert in storage layer pulls `tenantId` from the resolved session context, never `req.body`. |
| 3. Never trust frontend tenantId | API routes do not accept `tenantId` in body or query. Verified by route inspection in code review. |
| 4. Resolve active tenant on server | All tenant routes call `resolveActiveTenantId(req, res)` as the first line. |
| 5. Check role on writes | All POST/PUT/PATCH/DELETE call `checkTenantRole(req, res, tenantId, "analyst")`. |
| 6. Viewer is read-only | All GET routes use `"viewer"` minimum; only mutating routes require `"analyst"`. |
| 7. Tenant reads filter by active tenant | Storage methods take `tenantId` as a required parameter for all tenant_sif_* reads. |
| 8. PATCH/DELETE verify ownership | Each PATCH/DELETE first fetches row, calls `assertRecordBelongsToTenant`, returns 404 on mismatch (404, not 403, to avoid existence leaks). |
| 9. Global reads open to all logged-in users | `GET /api/sif*` (global) routes have no admin/role guard beyond session. |
| 10. Global writes require system admin | All `POST/PATCH/DELETE /api/sif/admin/*` routes use `checkSystemAdmin`. |
| 11. Do not break existing RLS | No changes to the 7 existing RLS-protected tables. No SIF table gets RLS in this plan. |
| 12. Do not enable new RLS | tenant_sif_* tables ship without RLS in Phase 3. They are candidates for a later RLS pass alongside the other 20+ tenant tables — that work is tracked in `POST_ADMIN_GUARD_SECURITY_CHECKPOINT.md` Section 7, item 2, and is **not** part of this module. |
| 13. Do not over-restrict global reads | SIF master / NAV / holdings / disclosure / manager-history reads remain open to all logged-in users. |
| 14. Hybrid features split global vs tenant | The 4 global tables hold shared SIF facts; the 6 tenant tables hold per-tenant interpretation. No mixing. |
| 15. If unsure, ask | Three open questions captured in Section 12. |

**Special note for Rule 14 (hybrid split):** `tenant_sif_decision` writes a parallel row in the existing `decisions` table for cross-portfolio decision search. Both are tenant-scoped; no global data is touched. The `decisions` row uses `companyId = sifMasterId` and `decisionType = "SIF"` — `companies` table itself is not modified.

---

## 11. Phased implementation roadmap

Each phase below is a future task. **Phase 1 (this document) is the only thing being delivered now.**

### Phase 2 — Global SIF master data (estimate: 2–3 days)
- New schema: `sif_master`, `sif_nav_history`, `sif_holdings_disclosure`, `sif_disclosure_event`, `sif_manager_history`.
- Storage layer additions for these 5 tables.
- 9 global routes (GET reads + admin writes per Section 9).
- Verification: anonymous probe of writes returns 401; logged-in non-admin returns 403; admin can CRUD.
- No UI yet.

### Phase 3 — Tenant research & decisions (2 days)
- New schema: 6 tenant_sif_* tables, all carrying `tenant_id`.
- Storage layer (tenant-scoped).
- Tenant routes for research, decision, checklist, holdings, comparison-notes, risk-flags (acknowledge/override only).
- Decision-memo write also inserts into existing `decisions` table.
- Verification: cross-tenant read returns empty; cross-tenant PATCH returns 404; viewer cannot write.
- UI: dashboard list + detail page shell with placeholders for other tabs.

### Phase 4 — SIF scoring (1–2 days)
- New file `server/sif-scoring.ts` — pure function, no DB writes.
- New route `GET /api/sif/:id/score` (tenant-aware for portfolio_fit factor).
- 11-factor breakdown surfaced in the UI on the Strategy & Risk tab and Decision Memo tab.
- Regime adjustment reuses MF regime detector.

### Phase 5 — Comparison engine (2 days)
- New file `server/sif-compare.ts`.
- New route `GET /api/sif/:id/comparison`.
- Side-by-side comparison UI tab.
- Reads from MF, PMS, ETF, companies — no writes to those tables.

### Phase 6 — Portfolio-fit engine (2 days)
- New file `server/sif-portfolio-fit.ts`.
- New route `GET /api/sif/:id/portfolio-fit`.
- Extends Portfolio X-Ray aggregator output via adapter, no X-Ray refactor.
- UI: Portfolio-fit tab.

### Phase 7 — Decision memo & PDF export (1 day)
- Decision Memo tab UI (Section 8.7).
- Wire all data together.
- Optional PDF export via existing client-side report generator (decide in Phase 3 — see Open Q3).

**Total estimate Phases 2–7: ~10 working days.** Phases are sequential because each depends on prior schemas/APIs. Phase 5 and 6 can run in parallel.

---

## 12. Open questions (need decisions before Phase 2 starts)

1. **Data source for SIF master.** SEBI's SIF rules are recent; no AMFI-style consolidated feed yet. Options: (a) manual admin upload of factsheet PDFs parsed via existing screenshot-parser, (b) per-AMC scraping, (c) wait for a paid feed. Recommendation: start with (a) — admin-only ingest route + GPT-4o parse → manual review → upsert. Acceptable for the 5–20 SIFs likely live in year 1.

2. **Close-ended SIF holdings — separate table or reuse `private_investments`?** They share a lot of LP-fund traits with PE funds tracked in `private_investments`. Two options: (a) keep both — open-ended SIFs in `tenant_sif_holding`, close-ended in `private_investments` with a discriminator. (b) put all SIF holdings in `tenant_sif_holding` and exclude them from PE views. Recommendation: (a), because close-ended SIFs behave operationally like PE commitments (capital calls + distributions) and the user already has muscle memory there.

3. **PDF-export decision memos.** Existing portfolio reports support PDF. Should SIF decision memos export too? Cost is small (the memo is mostly text). Recommendation: yes, in Phase 7, as a stretch goal.

4. **AIF data in the comparison.** The app has no AIF master today. Should the comparison column be (a) placeholder text "AIF not yet tracked", (b) a manual entry field per SIF decision memo, or (c) a precursor to an AIF research module? Recommendation: (b) for now, with (c) flagged as a future module.

5. **Does the SIF module belong under "Funds" alongside MF/PMS/ETF in the sidebar, or as its own top-level entry?** Recommendation: own top-level entry "SIF Research" — keeps discovery clean and signals the category is distinct.

6. **Lock-in & redemption window reminders.** Should `tenant_sif_holding.next_redemption_window` feed the existing Exit Calendar? Recommendation: yes — reuse the Exit Calendar component in Phase 6 via the existing aggregator pattern (no Exit Calendar refactor).

---

## Sign-off checklist before Phase 2 can start

- [ ] Decisions captured for the 6 open questions above.
- [ ] Confirmation that close-ended SIFs follow recommendation 12.2 (dual representation).
- [ ] Confirmation that we want admin-only manual ingestion in Phase 2 (no scraping).
- [ ] Acknowledge that no RLS will be enabled for the 6 new tenant_sif_* tables in this module — they are candidates for the later RLS-expansion pass.
- [ ] Acknowledge that no existing code is refactored — only new files are added.

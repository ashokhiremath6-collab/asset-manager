# SIF Phase 2 — Global Reference Data Plan

**Status:** Plan only. No code, schema, or routes are changed by this document.
**Scope:** Build only the global/public SIF master data foundation. Nothing tenant-owned. No engines. No UI write flows beyond admin ingestion.
**Parent plan:** `SIF_RESEARCH_MODULE_PLAN.md` (Sections 2, 9, 10, 11 — Phase 2 row).
**Standing rules:** The 15 Multi-Tenant Architecture Rules in `replit.md`.

---

## 0. What Phase 2 is, and what it is NOT

Phase 2 lays down the **public reference layer** for SEBI Specialised Investment Funds: the master catalog, NAV history, disclosed holdings, manager history, and material disclosure events. Every row is a fact about the fund itself, not about any user's interpretation. Reads open to all logged-in users; writes require system-admin.

**Phase 2 explicitly does NOT include** (deferred per Section 6):
- No tenant-owned SIF research, notes, decisions, holdings, checklists, comparison notes, or risk-flag overrides.
- No scoring engine.
- No comparison engine.
- No portfolio-fit engine.
- No decision memo.
- No new RLS policies on any table.
- No refactor of existing MF / PMS / AIF / ETF / PE modules.

---

## 1. Global SIF tables to create

All five tables are **public/global reference data**. No `tenant_id` column. No RLS.

### 1.1 `sif_master`
One row per SIF.

| Column | Type | Notes |
|---|---|---|
| `id` | varchar PK | `gen_random_uuid()` default |
| `amc` | text NOT NULL | |
| `name` | text NOT NULL | full scheme name |
| `short_name` | text | display label |
| `sebi_category` | text | SEBI's published SIF sub-category |
| `strategy_type` | text | enum-ish: `long_short_equity`, `event_driven`, `equity_arbitrage`, `derivatives_overlay`, `concentrated_value`, `multi_asset_macro`, `other` |
| `structure` | text | `open_ended` / `close_ended` / `interval` |
| `interval_window_days` | integer | nullable |
| `min_investment_inr` | real | typically ₹10 lakh+ |
| `min_top_up_inr` | real | nullable |
| `benchmark` | text | may be non-standard |
| `launch_date` | text (YYYY-MM-DD) | |
| `expense_ratio_pct` | real | TER |
| `performance_fee_terms` | text | freeform e.g. "20% over 8% hurdle, HWM" |
| `exit_load` | text | |
| `lock_in_months` | integer | nullable |
| `derivative_gross_limit_pct` | real | nullable |
| `short_exposure_limit_pct` | real | nullable |
| `unhedged_short_limit_pct` | real | nullable |
| `single_issuer_limit_pct` | real | nullable |
| `sector_limit_pct` | real | nullable |
| `factsheet_url` | text | |
| `sid_url` | text | |
| `kim_url` | text | |
| `monthly_disclosure_url_template` | text | |
| `aum_inr_cr` | real | latest AUM |
| `aum_as_of` | text | YYYY-MM-DD |
| `is_active` | boolean default true | so admins can hide wound-up SIFs without deleting history |
| `created_at` | timestamp default now | |
| `updated_at` | timestamp default now | |

Indexes: `(amc)`, `(strategy_type)`, `(structure)`, `(is_active)`.

### 1.2 `sif_nav_history`
| Column | Type | Notes |
|---|---|---|
| `id` | varchar PK | |
| `sif_id` | varchar FK → `sif_master.id` ON DELETE CASCADE | NOT NULL |
| `as_of_date` | text (YYYY-MM-DD) NOT NULL | |
| `nav` | real NOT NULL | |
| `source` | text | `factsheet` / `amc_portal` / `admin_upload` |
| `created_at` | timestamp default now | |

`UNIQUE (sif_id, as_of_date)`. Index `(sif_id, as_of_date DESC)`.

### 1.3 `sif_holdings_disclosure`
Disclosed monthly/quarterly portfolio. Sign-aware (negative weights = shorts).

| Column | Type | Notes |
|---|---|---|
| `id` | varchar PK | |
| `sif_id` | varchar FK → `sif_master.id` ON DELETE CASCADE | NOT NULL |
| `as_of_date` | text NOT NULL | |
| `instrument_name` | text NOT NULL | |
| `isin` | text | nullable for derivatives |
| `instrument_type` | text | `equity`, `equity_short`, `index_future`, `index_option`, `stock_future`, `stock_option`, `bond`, `cash`, `other` |
| `weight_pct` | real | net weight, sign-aware |
| `notional_pct` | real | gross notional including derivatives |
| `source` | text | |
| `created_at` | timestamp default now | |

Indexes: `(sif_id, as_of_date)`, `(isin)`.

### 1.4 `sif_disclosure_event`
Material announcements.

| Column | Type | Notes |
|---|---|---|
| `id` | varchar PK | |
| `sif_id` | varchar FK ON DELETE CASCADE | NOT NULL |
| `event_date` | text NOT NULL | |
| `event_type` | text | `strategy_change` / `manager_change` / `fee_revision` / `suspension` / `redemption_window_change` / `other` |
| `summary` | text NOT NULL | |
| `source_url` | text | |
| `created_at` | timestamp default now | |

Index `(sif_id, event_date DESC)`.

### 1.5 `sif_manager_history`
Mirrors the existing `mf_manager_history` shape. Public.

| Column | Type | Notes |
|---|---|---|
| `id` | varchar PK | |
| `sif_id` | varchar FK ON DELETE CASCADE | NOT NULL |
| `manager_name` | text NOT NULL | |
| `start_date` | text | YYYY-MM-DD |
| `end_date` | text | nullable for current |
| `is_current` | boolean default false | |
| `source` | text | |
| `created_at` | timestamp default now | |

Index `(sif_id, is_current)`.

**Drizzle conventions:** All five tables ship with matching `createInsertSchema` zod schemas in `shared/schema.ts`, `Insert*` / `Select*` types exported, and added to the storage import list. No existing tables are modified.

**Drift from parent plan:** Added `is_active` to `sif_master` and `created_at` to every table — pure additions for operational hygiene, no impact on later phases.

---

## 2. Public read routes (open to all logged-in users)

All routes sit behind the existing `app.use("/api", requireAuth, …)` gate in `server/routes.ts` — same authorization posture as `/api/companies` and `/api/mutual-fund-data` today. No tenant resolution, no role check.

| Method | Path | Returns |
|---|---|---|
| GET | `/api/sif` | array of `sif_master` rows (active only by default; `?includeInactive=1` for admins) |
| GET | `/api/sif/:id` | one `sif_master` row |
| GET | `/api/sif/:id/nav-history` | `sif_nav_history` rows, sorted desc; optional `?from=YYYY-MM-DD&to=YYYY-MM-DD` |
| GET | `/api/sif/:id/holdings-disclosure` | rows for the most recent `as_of_date` by default; `?asOf=YYYY-MM-DD` for a specific date; `?dates=1` to list available disclosure dates |
| GET | `/api/sif/:id/disclosure-events` | events sorted desc |
| GET | `/api/sif/:id/manager-history` | manager rows; current first |

These routes do **not** accept `tenantId` in body or query (rule 3). They do not call `resolveActiveTenantId`. They are read-only — no writes, no side effects.

---

## 3. System-admin-only write/import routes

All write routes are guarded by `checkSystemAdmin` from `server/adminGuard.ts` (same helper used in Phase B's 12 guarded routes). Unauthenticated → 401, non-admin → 403.

| Method | Path | Notes |
|---|---|---|
| POST | `/api/sif/admin/master` | create one SIF; body validated with `insertSifMasterSchema` |
| PATCH | `/api/sif/admin/master/:id` | partial update |
| DELETE | `/api/sif/admin/master/:id` | hard delete (cascades to NAV / holdings / events / managers) |
| POST | `/api/sif/admin/master/bulk` | array upsert keyed by `(amc, name)` |
| POST | `/api/sif/admin/:id/nav-history` | append NAV row(s); `onConflict (sif_id, as_of_date)` → update |
| POST | `/api/sif/admin/:id/holdings-disclosure` | replace-or-append disclosure for an `as_of_date`; admin specifies behavior via `?mode=append|replace` |
| POST | `/api/sif/admin/:id/disclosure-event` | append event |
| POST | `/api/sif/admin/:id/manager-history` | append manager row; when `is_current=true`, automatically marks any prior current row as ended on the new `start_date` |
| POST | `/api/sif/admin/ingest-factsheet` | multipart upload; reuses existing `screenshot-parser.ts` (GPT-4o vision) → returns a **parsed preview JSON** that the admin then reviews and posts to `/admin/master` or `/admin/:id/nav-history` etc. **No auto-commit.** |

Notes:
- Bulk endpoint is included so seeding 5–20 SIFs at once doesn't require 20 round trips.
- Ingestion route deliberately does not write to the master tables in one shot — it returns a preview the admin must explicitly confirm. This keeps GPT-4o parsing accidents from polluting public reference data.
- All admin write handlers will write an `audit_logs` row (admin user id, route, target id, action) — reuses the existing `auditLogs` table; no new audit table.

---

## 4. How SIF public data will be sourced or manually entered

There is no AMFI-style consolidated feed for SIFs in 2026. The plan is **admin-only manual ingestion**, in order of preference:

1. **Factsheet PDF upload** (primary path)
   - Admin uploads the AMC's monthly factsheet via `/api/sif/admin/ingest-factsheet`.
   - Existing `screenshot-parser.ts` extracts: scheme name, AMC, structure, min ticket, AUM, NAV, top holdings, manager, TER, perf-fee terms.
   - Server returns a preview JSON; admin edits in the UI; admin POSTs the cleaned data to the appropriate write route.

2. **Direct paste from SID/KIM** (fallback for fields the factsheet doesn't carry)
   - Admin form on the master-edit page accepts SID/KIM text; pasted fields populate the form. No parser change; just a textarea.

3. **Manual data entry** (always available)
   - Form-based create/edit of any field on `sif_master` and child tables.

4. **Bulk JSON upload** (for power use)
   - Single POST to `/api/sif/admin/master/bulk` with an array; useful for the initial seed when the admin has prepared a spreadsheet offline.

Explicitly **not** in Phase 2: scraping AMC websites, polling APIs, paid data feeds, scheduled jobs. All ingestion is admin-initiated and admin-reviewed.

NAV history will accumulate one row per disclosure date (monthly for most SIFs). Holdings disclosures arrive monthly or quarterly. The admin uploads on the same cadence.

---

## 5. UI screens for browsing global SIF data

Three read-only screens for all logged-in users, plus admin-only widgets on two of them. Lives under a new top-level sidebar entry **"SIF Research"** placed beneath "ETF Research".

### 5.1 SIF directory — `/sif`
- Table of all active SIFs from `sif_master`.
- Columns: name, AMC, strategy chip, structure chip, min ticket, TER, AUM, launch date, latest NAV (from `sif_nav_history` latest row).
- Filter chips: strategy type, structure, AMC.
- Search box (name / AMC substring).
- Sort by name / AUM / launch date / latest NAV change.
- **Admin-only buttons:** "Add SIF", "Bulk import", "Upload factsheet".
- No tenant decision badge in Phase 2 (no tenant decision tables exist yet).

### 5.2 SIF detail — `/sif/:id` (Phase 2 view)
Only two tabs in Phase 2 — the other five (Strategy & Risk, Portfolio-fit, Comparison, Decision memo, Performance with peers) all need engines or tenant data that don't exist yet.

**Header:** name, AMC, strategy chip, structure chip, min ticket, factsheet/SID/KIM links, AUM, launch date.

**Tab A: Overview** (default)
- All `sif_master` fields displayed in labelled cards: strategy, structure & liquidity, fees, limits, disclosures.
- Manager history list (from `sif_manager_history`).
- Disclosure events timeline (from `sif_disclosure_event`).
- **Admin-only:** "Edit", "Delete", "Append disclosure event", "Append manager".

**Tab B: NAV & holdings**
- NAV chart from `sif_nav_history` (line, 6m / 1y / 3y / since-launch toggles).
- Latest disclosed holdings table from `sif_holdings_disclosure`: instrument, type, weight, notional. Negative weights rendered in red as shorts.
- Date selector for prior disclosure snapshots.
- **Admin-only:** "Upload NAV row", "Upload holdings disclosure".

### 5.3 Admin ingestion modal (admin only)
- File upload (PDF) → calls `/api/sif/admin/ingest-factsheet` → shows the parsed preview JSON as an editable form → admin chooses target SIF (new or existing) → submits.
- Non-admins never see this modal; the button to open it is hidden when `req.user.isSystemAdmin === false`.

**No write UI for non-admins anywhere in Phase 2.**

---

## 6. What is explicitly deferred to later phases

The following are intentionally **NOT** built in Phase 2. They are listed in `SIF_RESEARCH_MODULE_PLAN.md` and tracked as proposed follow-up tasks (#8 and #9):

| Item | Phase | Why deferred |
|---|---|---|
| `tenant_sif_research` table + routes + UI | Phase 3 | Tenant-owned interpretation layer; needs its own approval per replit.md rule 15 |
| `tenant_sif_decision` table + routes + UI | Phase 3 | Same |
| `tenant_sif_holding` table + routes + UI | Phase 3 | Same |
| `tenant_sif_checklist` table + routes + UI | Phase 3 | Same |
| `tenant_sif_comparison_note` table + routes + UI | Phase 3 | Same |
| `tenant_sif_risk_flag` table + routes + UI | Phase 3 | Same |
| Parallel write into existing `decisions` table for SIF memos | Phase 3 | Tied to decision UI |
| SIF scoring engine (`server/sif-scoring.ts`) + `/api/sif/:id/score` | Phase 4 | Requires tenant context for portfolio_fit factor |
| SIF comparison engine + `/api/sif/:id/comparison` | Phase 5 | Reads MF/PMS/ETF data — needs decision-memo context to be useful |
| Portfolio-fit engine + `/api/sif/:id/portfolio-fit` | Phase 6 | Requires tenant holdings + X-Ray aggregator hookup |
| Decision-memo tab + PDF export | Phase 7 | Bundles all of the above |
| Strategy & Risk tab risk-flag panel | Phase 4 | Flags compute against scoring inputs |
| Comparison tab | Phase 5 | Needs engine |
| Portfolio-fit tab | Phase 6 | Needs engine |
| Performance tab peer benchmarks | Phase 4 or 5 | Needs MF-category lookup glue |
| RLS on any new SIF table | Future RLS-expansion task | Per replit.md rule 12 |
| Exit Calendar wiring for SIF lock-ins | Phase 6 | Needs tenant holdings |
| AIF reference module | Separate future module | Out of SIF scope |

---

## 7. Confirmation — tenant-owned SIF research and decisions are NOT in Phase 2

Explicitly confirmed:
- **No** `tenant_sif_research` table is created.
- **No** `tenant_sif_decision` table is created.
- **No** `tenant_sif_holding` table is created.
- **No** `tenant_sif_checklist` table is created.
- **No** `tenant_sif_comparison_note` table is created.
- **No** `tenant_sif_risk_flag` table is created.
- **No** writes to the existing `decisions` table from any SIF code.
- **No** tenant-resolution code path is added under `/api/sif/*`.
- **No** "save my decision", "add to watchlist", or "record subscription" buttons appear in the Phase 2 UI.
- The detail page shows public data only; nothing is per-user or per-tenant.

If a user wants to act on a SIF in Phase 2, they can only read the public data. Personal workflows arrive in Phase 3, which requires its own approval.

---

## 8. Confirmation — no new RLS will be enabled

Explicitly confirmed:
- **No** `ALTER TABLE … ENABLE ROW LEVEL SECURITY` is run on any of the five new tables.
- **No** `CREATE POLICY` statements are added to `scripts/applyRlsPolicies.ts`.
- The existing 7 RLS-protected tables (`rebalance_targets`, `goals`, `watchlist`, `notes`, `decisions`, `triggers`, `catalysts`) are not touched.
- The five new SIF tables are public reference data — RLS is conceptually inapplicable. Reads are open to all logged-in users by design (rule 9). Writes are gated at the route layer by `checkSystemAdmin` (rule 10), not by DB policy.
- When (later) the tenant_sif_* tables arrive in Phase 3, they will also ship without RLS — they will join the queue for the later RLS-expansion pass tracked in `POST_ADMIN_GUARD_SECURITY_CHECKPOINT.md`.

---

## 9. Rule-by-rule check (Phase 2 only)

| Rule | How Phase 2 honours it |
|---|---|
| 1. Tenant data has `tenant_id` | N/A — no tenant data in Phase 2 |
| 2. `tenant_id` set server-side only | N/A |
| 3. Never trust frontend `tenantId` | N/A — no route accepts or reads `tenantId` |
| 4. Resolve active tenant on server | N/A — no tenant routes |
| 5. Check role on writes | N/A for tenant role; system-admin role checked on every write via `checkSystemAdmin` |
| 6. Viewer is read-only | N/A — no tenant role surface |
| 7. Tenant reads filter by tenant | N/A |
| 8. PATCH/DELETE verify ownership | N/A for tenant; admin PATCH/DELETE simply verify the row exists |
| 9. Global reads open to all logged-in users | Yes — six GET routes mounted behind `requireAuth` only |
| 10. Global writes require system-admin | Yes — all nine admin routes use `checkSystemAdmin` |
| 11. Do not break existing RLS | Yes — the seven RLS-protected tables are untouched |
| 12. Do not enable new RLS | Yes — confirmed Section 8 |
| 13. Do not over-restrict global reads | Yes — reads only require authentication |
| 14. Hybrid features split global vs tenant | Yes — Phase 2 is global-only; tenant layer is its own future phase |
| 15. If unsure, ask | The six open questions from the parent plan are resolved below |

---

## 10. Decisions on the 6 open questions from the parent plan

Carrying forward and resolving the six open questions from `SIF_RESEARCH_MODULE_PLAN.md` Section 12. Only questions 1 and 5 affect Phase 2; the rest are noted but deferred.

| # | Question | Phase 2 decision |
|---|---|---|
| 1 | Source for SIF master data — manual upload vs scraping vs paid feed? | **Manual admin upload** (factsheet parse + bulk JSON). See Section 4. Locked in for Phase 2. |
| 2 | Close-ended SIFs in `tenant_sif_holding` or `private_investments`? | Deferred to Phase 3 approval. Not relevant to Phase 2. |
| 3 | PDF export for decision memos? | Deferred to Phase 7. |
| 4 | AIF data in comparison engine? | Deferred to Phase 5. |
| 5 | SIF sidebar placement — under "Funds" or its own top-level entry? | **Own top-level entry** — "SIF Research", placed below "ETF Research". Locked in for Phase 2. |
| 6 | Lock-in/redemption reminders into Exit Calendar? | Deferred to Phase 6 (needs tenant holdings). |

---

## 11. Phase 2 verification checklist (for implementer)

Before Phase 2 can be marked done:

- [ ] Five new tables exist in the database and `npm run db:push` is clean.
- [ ] Zod insert schemas + Insert/Select types exported from `shared/schema.ts`.
- [ ] Storage interface methods added to `IStorage` in `server/storage.ts` for all five tables; implemented in `DatabaseStorage`.
- [ ] Six GET routes return data when called by any logged-in user.
- [ ] Nine admin routes return 401 when unauthenticated.
- [ ] Nine admin routes return 403 when logged in as non-admin.
- [ ] Nine admin routes succeed when called by a system-admin user.
- [ ] Bulk insert tested with a small fixture (2–3 SIFs).
- [ ] Factsheet ingest route returns a preview JSON without writing to any table.
- [ ] `/sif` directory page renders and filters work.
- [ ] `/sif/:id` Overview and NAV & Holdings tabs render.
- [ ] Admin-only buttons are not present in the DOM when the user is not a system admin.
- [ ] No new RLS policies added to `scripts/applyRlsPolicies.ts`.
- [ ] No existing MF / PMS / AIF / ETF / PE file is modified.
- [ ] No existing route handler is modified.
- [ ] `npm run dev` boots cleanly.

---

## 12. Sign-off requested

Implementation will not start until you confirm:

- [ ] Five table shapes in Section 1 are acceptable (including the additions `is_active` and `created_at`).
- [ ] Six public reads and nine admin writes in Sections 2–3 are acceptable.
- [ ] Manual-upload-only sourcing strategy in Section 4 is acceptable for year 1.
- [ ] Two-tab Phase 2 detail page in Section 5 is acceptable (other tabs come with later phases).
- [ ] Confirmation that tenant tables and engines (Sections 6, 7) are correctly deferred.
- [ ] Confirmation that no new RLS in Phase 2 (Section 8).
- [ ] Decisions on open questions 1 and 5 in Section 10 are acceptable.

Once approved, Phase 2 implementation will be a single change touching only: `shared/schema.ts`, `server/storage.ts`, `server/routes.ts`, `server/sif-ingest.ts` (new), `client/src/pages/SIFDirectory.tsx` (new), `client/src/pages/SIFDetail.tsx` (new), `client/src/App.tsx` (sidebar route registration). No other file will be touched.

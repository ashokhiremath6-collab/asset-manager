# Equity Decision Desk — Pre-SaaS Security Audit

**Date:** May 2026  
**Scope:** Full audit of database structure, API routes, frontend access, auth, file handling, environment variables, and data-leak risks in preparation for multi-tenant conversion.  
**Files examined:** `shared/schema.ts`, `server/routes.ts`, `server/storage.ts`, `server/auth.ts`, `server/index.ts`, `server/db.ts`, `client/src/lib/api.ts`, all pages in `client/src/pages/`, `client/src/pages/Settings.tsx`

---

## 1. Database Structure

### 1.1 All Tables and Columns

| # | Table (ORM name → SQL name) | Key Columns | Has userId? |
|---|---|---|---|
| 1 | `sessions` → `session` | `sid` (PK), `sess` (jsonb), `expire` | — (system) |
| 2 | `groups` → `groups` | `id`, `name`, `createdBy`, `createdAt` | No — only `createdBy` |
| 3 | `groupMembers` → `group_members` | `id`, `groupId`, `userId`, `role`, `joinedAt` | Yes (is userId) |
| 4 | `users` → `users` | `id`, `username`, `password` | — (is the user) |
| 5 | `entities` → `entities` | `id`, `name`, `panNumber`, **`userId`** | Yes (nullable) |
| 6 | `entityAliases` → `entity_aliases` | `id`, `entityId`, `alias` | **No** |
| 7 | `portfolios` → `portfolios` | `id`, `name`, `type`, `parentId`, `manager`, `description`, `market`, `currency`, `entityId`, **`userId`**, `createdAt` | Yes (nullable) |
| 8 | `snapshots` → `snapshots` | `id`, `portfolioId`, `asOfDate`, `sourceName`, `totalValue`, `createdAt` | **No** |
| 9 | `equityHoldings` → `equity_holdings` | `id`, `snapshotId`, `entityId`, `companyName`, `ticker`, `exchange`, `market`, `currency`, `accountId`, `quantity`, `lotSize`, `avgCost`, `allocationPct`, `purchaseValue`, `marketPrice`, `currentValue`, `gainValue`, `gainPct`, `purchaseDate`, `needsReview`, `rawHoldingText`, `rawRowJson` | **No** |
| 10 | `companies` → `companies` | `id`, `name`, `ticker`, `exchange`, `market`, `currency`, `sector`, `createdAt` | **No** (shared registry) |
| 11 | `notes` → `notes` | `id`, `companyId`, `userId`, `thesis`, `bullCase`, `baseCase`, `bearCase`, `risksJson`, `updatedAt` | Yes (nullable) |
| 12 | `peers` → `peers` | `id`, `companyId`, `peerName`, `peerTicker` | **No** |
| 13 | `catalysts` → `catalysts` | `id`, `companyId`, `userId`, `date`, `description`, `expectedImpact`, `confidence`, `status` | Yes (nullable) |
| 14 | `triggers` → `triggers` | `id`, `companyId`, `userId`, `conditionText`, `rationale`, `triggerType`, `reviewDate` | Yes (nullable) |
| 15 | `decisions` → `decisions` | `id`, `companyId`, `userId`, `companyName`, `decisionType`, `rationale`, `confidence`, `sizing`, `whatWouldMakeMeWrong`, `reviewDate`, `outcomeNotes`, `createdAt` | Yes (nullable) |
| 16 | `watchlist` → `watchlist` | `id`, `companyId`, `userId`, `companyName`, `ticker`, `exchange`, `market`, `tags`, `entryCondition`, `alertKeywords`, `reminderDate`, `createdAt` | Yes (nullable) |
| 17 | `themes` → `themes` | `id`, `userId`, `name`, `geography`, `keywordsJson`, `industryBrief`, `risksText`, `indicatorsJson`, `createdAt`, `updatedAt` | Yes (nullable) |
| 18 | `themeCompanies` → `theme_companies` | `id`, `themeId`, `companyName`, `ticker`, `relevanceScore`, `rationale`, `qualityScore`, `growthScore`, `valuationScore`, `evidenceJson` | **No** |
| 19 | `themeSources` → `theme_sources` | `id`, `themeId`, `title`, `source`, `url`, `publishedAt`, `snippet` | **No** |
| 20 | `mutualFundData` → `mutual_fund_data` | `id`, `companyId`, `schemeCode`, `category`, `subCategory`, `fundHouse`, `fundManager`, `benchmark`, `investmentStyle`, `aum`, `expenseRatio`, `exitLoad`, `launchDate`, `return6m–5y`, `benchReturn1y–3y`, `categoryRank`, `categoryTotal`, `sharpeRatio`, `sortinoRatio`, `stdDeviation`, `maxDrawdown`, `beta`, `alpha`, `navLatest`, `navDate`, `returnSinceInception`, `manualPurchaseDate`, `prospectNotes`, `categoryOutlook`, `updatedAt` | **No** |
| 21 | `privateInvestments` → `private_investments` | `id`, `userId`, `entityId`, `companyName`, `sector`, `stage`, `instrumentType`, `investmentDate`, `amountInvested`, `currentValuation`, `stakePct`, `currency`, `status`, `moic`, `irr`, `exitDate`, `exitAmount`, `notes`, `contactPerson`, `createdAt`, `updatedAt` | Yes (nullable) |
| 22 | `privateEquityFunds` → `private_equity_funds` | `id`, `userId`, `entityId`, `fundName`, `fundManager`, `strategy`, `vintageYear`, `committedCapital`, `calledCapital`, `distributions`, `nav`, `dpi`, `tvpi`, `rvpi`, `irr`, `currency`, `status`, `investmentDate`, `maturityDate`, `notes`, `createdAt`, `updatedAt` | Yes (nullable) |
| 23 | `simulationPortfolios` → `simulation_portfolios` | `id`, `userId`, `name`, `theme`, `description`, `currency`, `createdAt`, `updatedAt` | Yes (nullable) |
| 24 | `simulationHoldings` → `simulation_holdings` | `id`, `simulationPortfolioId`, `companyName`, `ticker`, `exchange`, `market`, `currency`, `quantity`, `buyPrice`, `buyDate`, `notes`, `createdAt` | **No** |
| 25 | `mfPortfolioSnapshots` → `mf_portfolio_snapshots` | `id`, `userId`, `name`, `snapshotDate`, `notes`, `totalValue`, `totalInvested`, `avgScore`, `fundCount`, `createdAt` | Yes (nullable) |
| 26 | `mfSnapshotFunds` → `mf_snapshot_funds` | `id`, `snapshotId`, `fundName`, `schemeCode`, `category`, `entityName`, `currentValue`, `investedValue`, `return1y–5y`, `alpha3y–5y`, `sortinoRatio`, `sharpeRatio`, `maxDrawdown`, `compositeScore`, `decision`, `decisionLabel`, `decisionReason` | **No** |
| 27 | `mfPerformanceTrackers` → `mf_performance_trackers` | `id`, `userId`, `name`, `baselineSnapshotId`, `baselineDate`, `notes`, `status`, `createdAt`, `lastCheckpointAt` | Yes (nullable) |
| 28 | `mfPerformanceCheckpoints` → `mf_performance_checkpoints` | `id`, `trackerId`, `checkpointDate`, baseline/current metrics × 12, `baselineFundsJson`, `currentFundsJson`, `createdAt` | **No** |
| 29 | `pmsCashFlows` → `pms_cash_flows` | `id`, `portfolioId`, `date`, `amount`, `type`, `financialYear`, `description`, `createdAt` | **No** |
| 30 | `pmsChurn` → `pms_churn` | `id`, `portfolioId`, `fiscalYear`, `quarter`, `realizedStcg`, `realizedLtcg`, `turnover`, `tradesCount`, `notes`, `createdAt` | **No** |
| 31 | `pmsIndustrySchemes` → `pms_industry_schemes` | `id`, all strategy/performance columns, `createdAt`, `updatedAt` | **No** (public data) |
| 32 | `peIndustryFunds` → `pe_industry_funds` | `id`, all fund/performance columns, `createdAt`, `updatedAt` | **No** (public data) |
| 33 | `goals` → `goals` | `id`, `userId`, `name`, `targetAmount`, `targetDate`, `currentAmount`, `currency`, `category`, `priority`, `notes`, `linkedPortfolioIds`, `createdAt`, `updatedAt` | Yes (nullable) |
| 34 | `rebalanceTargets` → `rebalance_targets` | `id`, `userId`, `name`, `dimension`, `targetPct`, `thresholdPct`, `createdAt` | Yes (nullable) |
| 35 | `auditEvents` → `audit_events` | `id`, `userId`, `entityType`, `entityId`, `action`, `details`, `metadata`, `createdAt` | Yes (nullable) |
| 36 | `aiInsights` → `ai_insights` | `id`, `userId`, `type`, `title`, `content`, `context`, `createdAt` | Yes (nullable) |
| 37 | `debtFunds` → `debt_funds` | `id`, `userId`, `fundName`, `schemeCode`, `category`, `subCategory`, `fundHouse`, `fundManager`, `benchmark`, `investedAmount`, `currentValue`, `units`, `nav`, `purchaseDate`, all credit quality and return columns, `notes`, `createdAt`, `updatedAt` | Yes (nullable) |
| 38 | `insurancePolicies` → `insurance_policies` | `id`, `userId`, `policyNumber`, `policyName`, `insurer`, `policyType`, `planName`, `premiumAmount`, `sumAssured`, `currentValue`, `maturityDate`, `startDate`, `premiumFrequency`, `status`, `nominee`, `units`, `nav`, `fundValue`, `notes`, `source`, `createdAt`, `updatedAt` | Yes (nullable) |
| 39 | `fixedIncomeHoldings` → `fixed_income_holdings` | `id`, `userId`, `instrumentName`, `isin`, `instrumentType`, `quantity`, `faceValuePerUnit`, `purchasePrice`, `currentValue`, `couponRate`, `maturityDate`, `issuer`, `creditRating`, `interestFrequency`, `notes`, `createdAt`, `updatedAt` | Yes (nullable) |
| 40 | `researchedEquities` → `researched_equities` | `id`, `userId`, `companyId`, `createdAt` | Yes (nullable) |
| 41 | `mfManagerHistory` → `mf_manager_history` | `id`, `companyId`, `managerName`, `startDate`, `endDate`, `isCurrent`, `source`, `notes`, `createdAt` | **No** |
| 42 | `appSettings` → `app_settings` | `key` (PK), `valueJson`, `updatedAt` | **No** (system-wide) |
| 43 | `manualPortfolios` → `manual_portfolios` | `id`, **`userId` (NOT NULL)**, `name`, `description`, `currency`, `createdAt`, `updatedAt` | Yes (**NOT NULL** — only strictly owned table) |
| 44 | `manualTransactions` → `manual_transactions` | `id`, `portfolioId`, `assetType`, `transactionType`, `date`, `ticker`, `name`, `quantity`, `pricePerUnit`, `amount`, `brokerage`, `currency`, `notes`, `exchange`, `schemeCode`, `createdAt` | **No** |
| 45 | `systemCache` → `system_cache` | `key` (PK), `value`, `updatedAt` | **No** (system-wide) |

### 1.2 User-data Tables Missing userId

These tables hold user-created or user-specific data but have no direct `userId` column — ownership is inferred only through a parent-table FK chain:

| Table | Why it's user data | Ownership chain |
|---|---|---|
| `snapshots` | Portfolio upload data — very sensitive | `portfolioId → portfolios.userId` |
| `equityHoldings` | Individual stock holdings — very sensitive | `snapshotId → snapshots → portfolios.userId` |
| `entityAliases` | Tied to user's entities | `entityId → entities.userId` |
| `simulationHoldings` | Virtual portfolio positions | `simulationPortfolioId → simulationPortfolios.userId` |
| `mfSnapshotFunds` | Mutual fund snapshot detail | `snapshotId → mfPortfolioSnapshots.userId` |
| `mfPerformanceCheckpoints` | Tracker history | `trackerId → mfPerformanceTrackers.userId` |
| `pmsCashFlows` | PMS cash flow records | `portfolioId → portfolios.userId` |
| `pmsChurn` | PMS tax/churn data | `portfolioId → portfolios.userId` |
| `themeCompanies` | User's theme research | `themeId → themes.userId` |
| `themeSources` | User's theme sources | `themeId → themes.userId` |
| `manualTransactions` | Transaction history | `portfolioId → manualPortfolios.userId` |
| `peers` | User-curated peers | `companyId → companies` (no userId chain) |
| `mfManagerHistory` | Fund manager history | `companyId → companies` (no userId chain) |

### 1.3 Shared/Global Tables (Intentionally No userId)

`companies`, `pmsIndustrySchemes`, `peIndustryFunds`, `appSettings`, `systemCache`, `sessions` — these are either public reference data or system tables. Their global nature is intentional but becomes a problem for multi-tenancy (see Section 7).

---

## 2. API Routes and Server Actions

**Global auth middleware** (`server/routes.ts` lines 409–412): all `/api/*` routes run `requireAuth` except `/api/login`, `/api/register`, and `/api/logout`.

### 2.1 Authentication & User Management

| Method | Path | Action | Auth | Ownership check |
|---|---|---|---|---|
| POST | `/api/register` | Write — create user | None | — |
| POST | `/api/login` | Read — authenticate | None | — |
| POST | `/api/logout` | Delete — session | Yes | Self only |
| GET | `/api/user` | Read — current user | Yes | Self only |
| GET | `/api/admin/users` | Read — all users | `requireAdmin` | Hardcoded UUID check |
| POST | `/api/admin/users/:id/reset-password` | Update — password | `requireAdmin` | Hardcoded UUID check |
| DELETE | `/api/admin/users/:id` | Delete — user | `requireAdmin` | Hardcoded UUID check |

### 2.2 Groups

| Method | Path | Action | Auth | Ownership check |
|---|---|---|---|---|
| GET | `/api/groups` | Read | Yes | Filtered by `userId` |
| POST | `/api/groups` | Write | Yes | Sets `userId` from session |
| GET | `/api/groups/:id/members` | Read | Yes | Checks membership |
| POST | `/api/groups/:id/members` | Write | Yes | Checks group admin role |
| DELETE | `/api/groups/:id/members/:userId` | Delete | Yes | Admin or self-removal |
| DELETE | `/api/groups/:id` | Delete | Yes | Checks group admin role |

### 2.3 Portfolios and Entities

| Method | Path | Action | Auth | Ownership check |
|---|---|---|---|---|
| GET | `/api/portfolios` | Read | Yes | `getVisibleUserIds` (user + groups) |
| GET | `/api/portfolios/:id` | Read | Yes | Partial — visible entities only |
| POST | `/api/portfolios` | Write | Yes | Sets `userId` from session |
| PATCH | `/api/portfolios/:id` | Update | Yes | **No ownership check on `:id`** |
| DELETE | `/api/portfolios/:id` | Delete | Yes | **No ownership check on `:id`** |
| GET | `/api/entities` | Read | Yes | `getVisibleUserIds` |
| POST | `/api/entities` | Write | Yes | Sets `userId` from session |
| GET | `/api/entity-aliases` | Read | Yes | **No user filter** |
| POST | `/api/entity-aliases` | Write | Yes | No user filter |
| DELETE | `/api/entity-aliases/:id` | Delete | Yes | No user filter |

### 2.4 Snapshots and Holdings

| Method | Path | Action | Auth | Ownership check |
|---|---|---|---|---|
| GET | `/api/snapshots` | Read | Yes | **`storage.getSnapshots()` — returns ALL snapshots, no user filter** |
| GET | `/api/snapshots/:id` | Read | Yes | Fetches by ID, no ownership check |
| DELETE | `/api/snapshots/:id` | Delete | Yes | **No ownership check on `:id`** |
| PATCH | `/api/holdings/:id` | Update | Yes | **No ownership check on `:id`** |
| POST | `/api/snapshots/upload` | Write — parse + store | Yes | Associates via entity lookup |
| POST | `/api/snapshots/confirm` | Write | Yes | Resolves via `userId` context |
| POST | `/api/snapshots/upload-wealth-register` | Write — parse + store | Yes | Associates via portfolio id |

### 2.5 Financial Research Tools (Read-only / External Data)

| Method | Path | Auth |
|---|---|---|
| GET `/api/forecast/*` | Stock price forecasting (Yahoo Finance / Screener.in) | Yes |
| GET `/api/company-dossier/*` | Company dossier (external APIs) | Yes |
| GET `/api/mf-research/*` | MF research (AMFI / Groww) | Yes |
| GET `/api/etf-research/*` | ETF research (Yahoo Finance) | Yes |
| GET `/api/sector-heatmap` | Sector ETF data | Yes |
| GET `/api/forensic/*` | Forensic accounting analysis | Yes |

### 2.6 Write Routes With Missing Ownership Checks

These routes accept a user-controlled `:id` in the URL but do not verify the caller owns that record before modifying or deleting it:

| Route | Risk |
|---|---|
| `PATCH /api/portfolios/:id` | Any auth'd user can rename/update any portfolio |
| `DELETE /api/portfolios/:id` | Any auth'd user can delete any portfolio |
| `DELETE /api/snapshots/:id` | Any auth'd user can delete any snapshot |
| `PATCH /api/holdings/:id` | Any auth'd user can edit any holding |
| `DELETE /api/private-investments/:id` | Relies on storage layer, no route-level check |
| `DELETE /api/private-equity-funds/:id` | Same |
| `DELETE /api/goals/:id` | Same |
| `DELETE /api/rebalance-targets/:id` | Same |
| `DELETE /api/debt-funds/:id` | Same |
| `DELETE /api/insurance-policies/:id` | Same |
| `DELETE /api/fixed-income-holdings/:id` | Same |

### 2.7 Routes That Fetch Without User Filter

| Route | Issue |
|---|---|
| `GET /api/snapshots` | Calls `storage.getSnapshots()` with no userId — **returns every snapshot in the database** |
| Portfolio X-Ray route | Calls `storage.getSnapshots()` unfiltered, then filters by visible portfolios in JS |
| Stress Test route (line 5799) | Same pattern — `storage.getSnapshots()` unfiltered |
| Tax Center route (line 6247) | Same pattern |
| `GET /api/entity-aliases` | No user filter at all |
| `GET /api/companies` | Intentionally global, but all users share the same company registry |

---

## 3. Frontend Data Access

### 3.1 Summary by Page

All 47 pages access data exclusively through `fetch` calls to `/api/*` routes via `client/src/lib/api.ts`. There is **zero direct database access from the frontend** — Drizzle ORM is server-only.

| Page | Reads | Writes | Frontend-only filtering |
|---|---|---|---|
| `AiInsights.tsx` | Yes | Yes | No |
| `AuditTrail.tsx` | Yes | No | No |
| `AuthPage.tsx` | No | Yes | No |
| `BridgeAnalysis.tsx` | Yes | No | **Yes** — type/sort filtering on full result |
| `CasImport.tsx` | Yes | Yes | No |
| `CorrelationMatrix.tsx` | Yes | No | No |
| `Dashboard.tsx` | Yes | No | No |
| `DebtFunds.tsx` | Yes | Yes | **Yes** — credit aggregation |
| `EarningsCalendar.tsx` | Yes | No | **Yes** — date range |
| `ExitCalendar.tsx` | Yes | No | **Yes** — status/type |
| `FixedIncome.tsx` | Yes | Yes | No |
| `ForecastTool.tsx` | Yes | No | No |
| `ForeignStocks.tsx` | Yes | Yes | **Yes** — group selection |
| `Goals.tsx` | Yes | Yes | No |
| `GroupsPage.tsx` | Yes | Yes | No |
| `InsurancePolicies.tsx` | Yes | Yes | No |
| `Journal.tsx` | Yes | Yes | No |
| `ManualPortfolio.tsx` | Yes | Yes | No |
| `MFConsolidated.tsx` | Yes | No | **Yes** — holdings filtering |
| `MfDecisionEngine.tsx` | Yes | Yes | **Yes** — sorting/mapping |
| `MutualFunds.tsx` | Yes | Yes | No |
| `Opportunities.tsx` | Yes | Yes | No |
| `Portfolio.tsx` | Yes | Yes | **Yes** — sector sorting |
| `PortfolioXRay.tsx` | Yes | No | No |
| `PrivateEquity.tsx` | Yes | Yes | No |
| `PrivateInvestments.tsx` | Yes | Yes | No |
| `Rebalancing.tsx` | Yes | Yes | No |
| `Reports.tsx` | Yes | No | **Yes** — key filtering |
| `Research.tsx` | Yes | Yes | **Yes** — sector search |
| `SectorHeatmap.tsx` | Yes | No | **Yes** — threshold display |
| `Settings.tsx` | Yes | Yes | No |
| `Simulations.tsx` | Yes | Yes | No |
| `TaxCenter.tsx` | Yes | Yes | No |
| `Watchlist.tsx` | Yes | Yes | No |

### 3.2 Frontend-only Filtering Risk

The pages above that do frontend filtering all receive **server-filtered data first** (scoped to the user's visible IDs). The filtering is cosmetic UI behaviour (sorting, search box, date pickers). No private data from other users is sent to the client and then filtered out in JS — the risk is not here. The one exception is the Portfolio X-Ray page which calls `GET /api/snapshots` (the unfiltered endpoint) — but then filters in the route handler code before returning, not in the browser.

### 3.3 Admin UUID Exposed in Frontend

`client/src/pages/Settings.tsx` line 14:
```ts
const ADMIN_USER_ID = "c06e9493-9ccd-4578-aa88-276bed0fa12c";
```
This hardcoded UUID is shipped to every user's browser in the JavaScript bundle. Any user who opens DevTools can see the admin account's UUID.

---

## 4. Authentication and Authorization

### 4.1 Authentication Mechanism

- **Strategy:** `passport-local` with username/password
- **Hashing:** `crypto.scrypt` with 16-byte random salt per user (`server/auth.ts` lines 10–21)
- **Sessions:** `express-session` backed by PostgreSQL via `connect-pg-simple`, stored in the `session` table
- **Cookie settings:** `httpOnly: true`, `sameSite: "lax"`, 30-day `maxAge`
- **Session secret:** Read from `SESSION_SECRET` env var — but has an **insecure hardcoded fallback**: `"equity-decision-desk-secret-key-change-in-prod"` (`server/index.ts` line 133). If the env var is not set, this known literal is used.

### 4.2 Route Protection

- Global middleware at `server/routes.ts` lines 409–412 applies `requireAuth` to all `/api/*` routes
- Exceptions (public): `POST /api/login`, `POST /api/register`, `POST /api/logout`
- Admin routes: additionally gated by `requireAdmin`, which checks `req.user.id === ADMIN_USER_ID` (hardcoded UUID)

### 4.3 User Linking to Records

Most tables have a nullable `userId` column. A startup migration (`server/index.ts` lines 151–176) assigns any `null`-userId records to the first registered user. `manualPortfolios.userId` is the only column declared `NOT NULL`.

### 4.4 Roles and Permissions

- **Single admin role:** hardcoded UUID comparison, no role column in the `users` table
- **Group roles:** `group_members.role` is `"admin"` or `"member"` — used to gate group management actions
- **No RBAC beyond this** — there is no `role` column on `users`, no permission table, no row-level security at the database layer

### 4.5 Pages That Should Require Login But Currently Do Not

All pages are rendered client-side behind a React router. The auth check is enforced at the API level, not at the page-render level. A non-authenticated user who navigates to `/dashboard` will see the page shell but all data fetches will return 401. This is acceptable for an SPA but means the page HTML/JS is publicly downloadable. No server-side page protection exists.

`GET /api/register` and `GET /api/login` are intentionally public — correct.

---

## 5. File Uploads and Storage

### 5.1 Upload Endpoints

| Route | Purpose | File types accepted |
|---|---|---|
| `POST /api/snapshots/upload` | CAS PDF / Excel / screenshot import | PDF, XLSX, PNG, JPG |
| `POST /api/snapshots/upload-wealth-register` | Wealth register Excel | XLSX |
| `POST /api/mutual-funds/bulk-import-excel` | MF holdings Excel | XLSX |
| `POST /api/mutual-funds/bulk-import` | MF screenshot import | PNG, JPG |
| `POST /api/private-investments/import-excel` | Private investments Excel | XLSX |
| `POST /api/private-equity/import` | PE fund data | XLSX, PDF, PNG, JPG |
| `POST /api/debt-funds/import-excel` | Debt fund Excel | XLSX |
| `POST /api/debt-funds/import-screenshot` | Debt fund screenshot | PNG, JPG |
| `POST /api/cas/parse` | CAS PDF parse (preview only) | PDF |

### 5.2 Storage Mechanism

Multer is configured with **`memoryStorage()`** (`server/routes.ts` line 23):
```ts
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
```

**Files are never written to disk and never stored persistently.** They are parsed in RAM, data is extracted and written to the database, and the buffer is discarded. There are no storage buckets, no upload paths, no persistent file objects, and no public/private file URLs. There is no file storage risk.

---

## 6. Environment Variables and Secrets

| Variable | Used in | Notes |
|---|---|---|
| `DATABASE_URL` | `server/db.ts`, `drizzle.config.ts` | PostgreSQL connection string. Server-only. |
| `SESSION_SECRET` | `server/index.ts` line 133 | Signs session cookies. **Has insecure hardcoded fallback.** Server-only. |
| `AI_INTEGRATIONS_OPENAI_API_KEY` | `server/ai-insights.ts`, `server/replit_integrations/` | OpenAI API key via Replit integration. Server-only. |
| `AI_INTEGRATIONS_OPENAI_BASE_URL` | Same files | OpenAI base URL. Server-only. |
| `PORT` | `server/index.ts` | HTTP port, defaults to 5000. Server-only. |
| `NODE_ENV` | `server/index.ts`, `vite.config.ts` | Environment flag. |
| `REPL_ID` | `vite.config.ts` | Replit platform identifier. Build-time only. |
| `REPLIT_INTERNAL_APP_DOMAIN` | `vite-plugin-meta-images.ts` | Replit internal domain. Build-time only. |
| `REPLIT_DEV_DOMAIN` | `vite-plugin-meta-images.ts` | Replit dev domain. Build-time only. |

**No secret values appear in browser-accessible frontend code.** All API keys, database URLs, and session secrets are read server-side only. The only sensitive value that leaks to the client is the admin UUID (see Section 3.3), which is not a secret per se but exposes an account identifier.

---

## 7. Data-Leak Risks

### 7.1 Critical: `storage.getSnapshots()` Has No User Filter

**Severity: Critical**  
`storage.getSnapshots()` (`server/storage.ts` line 380) performs a bare `SELECT * FROM snapshots` with no `WHERE userId = ?` clause. It is called in at least 6 route handlers:

- `server/routes.ts` line 38 (startup migration — intentional)
- `server/routes.ts` line 1336 (`GET /api/snapshots` — **exposed to any authenticated user**)
- `server/routes.ts` line 3605 (Portfolio X-Ray)
- `server/routes.ts` line 5799 (Stress Test)
- `server/routes.ts` line 6247 (Tax Center)
- `client/src/pages/PortfolioXRay.tsx` calls `api.getSnapshots` which hits the unfiltered route

`GET /api/snapshots` currently returns every snapshot from every user in the database to any authenticated caller. Holdings (the most sensitive financial data in the app) can be fetched by enumerating snapshot IDs returned from this endpoint.

### 7.2 High: PATCH/DELETE on Portfolios, Snapshots, and Holdings Accept Any ID

**Severity: High**  
The following routes accept a user-supplied `:id` in the URL and call the storage layer without first verifying that the authenticated user owns the record:

- `PATCH /api/portfolios/:id` — can rename any user's portfolio
- `DELETE /api/portfolios/:id` — can delete any user's portfolio and cascade to all its snapshots and holdings
- `DELETE /api/snapshots/:id` — can delete any snapshot
- `PATCH /api/holdings/:id` — can edit any holding record

An attacker who knows or guesses a UUID (or enumerates from the `GET /api/snapshots` leak) can modify or destroy another user's data.

### 7.3 High: All `userId` Columns Are Nullable

**Severity: High**  
With the exception of `manualPortfolios.userId`, every `userId` column is `nullable`. This means:
- A bug or crash mid-write could create a record with `userId = NULL`
- The startup migration patches these records by assigning them to the first user — this is a fragile recovery mechanism
- In a multi-tenant environment, a `NULL` userId record has undefined ownership and could be visible to all users depending on how queries are written

### 7.4 Medium: `companies` Table Is a Shared Global Registry

**Severity: Medium**  
All users share the same `companies` table. Notes, catalysts, triggers, watchlist entries, and decisions are all linked to `companies.id`. This means:
- If User A creates a company record for their research, it becomes visible to User B when they search
- In a single-family office context this is intentional; in a multi-tenant SaaS context it is a tenant data bleed

### 7.5 Medium: Admin UUID Is Hardcoded and Visible in Client Bundle

**Severity: Medium**  
`client/src/pages/Settings.tsx` line 14 ships `ADMIN_USER_ID = "c06e9493-9ccd-4578-aa88-276bed0fa12c"` to every user's browser. Any user can identify the admin account by opening the browser's source inspector. The UUID itself grants no access, but it reduces the obscurity of the admin account.

### 7.6 Medium: SESSION_SECRET Has Insecure Fallback

**Severity: Medium**  
`server/index.ts` line 133:
```ts
secret: process.env.SESSION_SECRET || "equity-decision-desk-secret-key-change-in-prod"
```
If `SESSION_SECRET` is not set in the environment, sessions are signed with this known literal. An attacker who knows this value can forge valid session cookies for any user account.

### 7.7 Low: No PostgreSQL Row-Level Security

**Severity: Low (defense-in-depth gap)**  
All data isolation is enforced at the application layer only. There are no `POLICY` definitions on any table. A SQL injection vulnerability, a compromised application server, or a direct database connection (e.g. from a Replit shell) would bypass all ownership checks and expose all users' data.

### 7.8 Low: `entity_aliases` Route Has No User Filter

**Severity: Low**  
`GET /api/entity-aliases` returns all aliases from the table regardless of which user owns the parent entity. Entity aliases hold PAN-linked name variants — in a multi-tenant context these should be scoped to the visible entity set.

---

## 8. Recommended Migration Plan

### Phase 0 — Fix Critical Bugs Before Onboarding Any New Tenants

These must be done before adding a second real user or marketing the product:

| Priority | Action | File | Specific change |
|---|---|---|---|
| **P0-1** | Fix `storage.getSnapshots()` | `server/storage.ts` | Add `userId: string[]` parameter; join through `portfolios` to filter by owner |
| **P0-2** | Fix `GET /api/snapshots` | `server/routes.ts` line 1336 | Pass `await getVisibleUserIds(req)` to the storage call |
| **P0-3** | Add ownership check to `PATCH /api/portfolios/:id` | `server/routes.ts` | Fetch portfolio first; verify `portfolio.userId` is in `getVisibleUserIds(req)` |
| **P0-4** | Add ownership check to `DELETE /api/portfolios/:id` | `server/routes.ts` | Same pattern |
| **P0-5** | Add ownership check to `DELETE /api/snapshots/:id` | `server/routes.ts` | Fetch snapshot → portfolio → verify userId |
| **P0-6** | Add ownership check to `PATCH /api/holdings/:id` | `server/routes.ts` | Fetch holding → snapshot → portfolio → verify userId |
| **P0-7** | Remove hardcoded `SESSION_SECRET` fallback | `server/index.ts` line 133 | Throw on startup if env var is absent: `if (!process.env.SESSION_SECRET) throw new Error(...)` |

### Phase 1 — Schema Hardening

| Priority | Action |
|---|---|
| **P1-1** | Add `NOT NULL` constraint to `entities.userId`, `portfolios.userId`, `privateInvestments.userId`, `simulationPortfolios.userId`, and all other user-data table userId columns |
| **P1-2** | Remove the startup migration that assigns null-userId records to user #1 — replace with a proper one-time data repair migration |
| **P1-3** | Add `userId` column (NOT NULL, FK to `users.id`) to: `snapshots`, `equityHoldings` (or enforce access only via portfolio chain), `simulationHoldings`, `pmsCashFlows`, `pmsChurn`, `mfSnapshotFunds`, `mfPerformanceCheckpoints` |

### Phase 2 — Multi-Tenant Company Registry

The `companies` table is the trickiest issue. Options in order of safety:

1. **Preferred:** Add a nullable `userId` column to `companies`. User-created companies are owned; globally-seeded companies have `userId = NULL` and are readable by all. Queries filter `WHERE userId = ANY($visibleIds) OR userId IS NULL`.
2. **Alternative:** Namespace company identifiers by tenant (e.g. `{ticker}_{userId_prefix}`) and duplicate records per tenant.
3. **Avoid:** Keeping the table fully shared — all user research (notes, catalysts, triggers, decisions, watchlist) is anchored to companies, making full tenant isolation impossible without changing all these FKs.

### Phase 3 — Admin System Cleanup

| Action |
|---|
| Add a `role` column (`"user"`, `"admin"`) to the `users` table |
| Remove the hardcoded `ADMIN_USER_ID` UUID from both `server/routes.ts` and `client/src/pages/Settings.tsx` |
| Replace `requireAdmin` with a DB-driven role check |

### Phase 4 — PostgreSQL Row-Level Security (Defense in Depth)

Once schema ownership is clean, add RLS as a second layer. Minimum policies needed:

```sql
-- Enable RLS on all user-data tables
ALTER TABLE portfolios ENABLE ROW LEVEL SECURITY;
ALTER TABLE snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE equity_holdings ENABLE ROW LEVEL SECURITY;
-- ... (repeat for all 23 user-data tables)

-- Example policy (portfolios)
CREATE POLICY tenant_isolation ON portfolios
  USING (user_id = current_setting('app.current_user_id')::uuid);

-- The app sets this at the start of each request:
-- SET LOCAL app.current_user_id = '<userId>';
```

This requires the app to set a session-local variable before each query. It ensures that even a SQL injection or a rogue admin script cannot leak cross-tenant data.

### Phase 5 — Audit and Monitoring

| Action |
|---|
| Ensure `audit_events` table captures all write operations with the acting `userId` |
| Add logging for any cross-user access attempt (ownership check failures) |
| Add rate limiting on upload and AI-insight endpoints |

### Summary: Riskiest Areas to Fix Before Adding Features

1. **`GET /api/snapshots` data leak** — any authenticated user can read all financial holdings. Fix first.
2. **PATCH/DELETE without ownership checks** — any authenticated user can destroy any record. Fix second.
3. **Hardcoded SESSION_SECRET fallback** — session cookie forgery risk. Fix third.
4. **Nullable userId columns** — data integrity gap. Fix fourth.
5. **Admin UUID in client bundle** — low urgency but should be addressed before launch.
6. **No RLS** — acceptable for now; add after schema is clean.

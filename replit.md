# Equity Decision Desk

## Overview
Equity Decision Desk is a professional equity portfolio management application designed to streamline investment decision-making for serious investors. It provides comprehensive tools for managing diverse portfolios, including direct equities, PMS, mutual funds, and private investments. The application offers consolidated views, live financial data integration, in-depth company and fund research through dynamic dossiers, theme-based opportunity exploration, robust watchlist management, and advanced analytical capabilities to optimize investment strategies.

## User Preferences
- Professional financial aesthetic with data density and clarity
- Inter/JetBrains Mono fonts
- Dark sidebar navigation
- NSE tickers use .NS suffix for Yahoo Finance (e.g., RELIANCE.NS)
- Entity short names: Cellular, Cosmos, Cabernet, Astec Crop Care
- Yahoo Finance data cached with 5-minute staleTime

## System Architecture
- **Frontend**: React, Vite, TypeScript, Tailwind CSS, shadcn/ui for a modern, responsive UI.
- **Backend**: Express.js with TypeScript for a robust API layer.
- **Database**: PostgreSQL, managed with Drizzle ORM.
- **State Management**: TanStack Query for data fetching and caching.
- **UI/UX Decisions**: Supports multi-portfolio management across various investment types. Features dynamic dossiers for companies and mutual funds with multiple tabs for comprehensive analysis, including peer comparison and automated recommendations. Includes portfolio dashboards with entity breakdowns, top positions, movers, cross-portfolio aggregation, and multi-currency support. Visualizations such as pie charts and NAV line charts are integrated.
- **Technical Implementations**:
    - **Entity System & Data Ingestion**: Canonical entities with fuzzy matching and support for Excel, PDF, and screenshot imports for holdings.
    - **Ticker Resolution**: Systemic, market-aware ticker auto-resolution with caching for Indian and international markets.
    - **Multi-currency Support**: Comprehensive currency detection, formatting, and live conversion.
    - **Classification & Deduplication**: Dynamic market cap and industry classification, and systemic deduplication for holdings.
    - **Mutual Fund Analysis**: Benchmark comparison against NIFTY 500 TRI with alpha display. A composite scoring system (0–5) assesses fund quality across 11 weighted factors: Returns (50%), Sortino (10%), Drawdown (7%), Sharpe (5%), Cap Size Concentration (5%), Cost (5%), Sector Concentration (4%), Diversification (4%), Position Size (4%), AUM (3%), Fund Age (3%). Includes guardrails (return floor, cost ceiling, concentration cap), market regime adjustments, and portfolio analytics (market cap distribution, sector allocation, weighted avg expense ratio). Decision thresholds: BUY ≥4.0, HOLD_ACCUMULATE ≥3.4, HOLD_WATCH ≥3.0, REDUCE ≥2.6, SELL <2.6. Automatic profile population and detail fetching (AUM, expense ratio) from external APIs. Category ranking and analysis are also auto-populated.
    - **Private Investments & Equity**: Dedicated modules for tracking unlisted investments (privateInvestments table) and LP fund commitments (privateEquityFunds table) with MOIC/IRR/DPI/TVPI calculations. Aggregation includes these values with FX normalization.
    - **Simulations**: Virtual portfolio system for testing investment themes with live returns tracking.
    - **MF Portfolio Snapshots**: Allows saving mutual fund portfolio states at specific dates for temporal tracking and comparison.
    - **PMS Real IRR Tracker**: Calculates Stated and Real IRR for PMS portfolios, accounting for tax payments.
    - **MF Decision Engine**: Automated mutual fund recommendation engine using a server-side scoring system based on returns, risk, correlation, and cost efficiency, with regime-aware adjustments. Multi-source data pipeline: primary from mfapi.in (NAV history for returns, Sharpe, Sortino, drawdown, std deviation), with Groww API fallback for returns (fundReturn1y/3y/5y), fund age (launchDate), and fund details. Retry logic (2 retries with backoff) on mfapi.in. Staleness threshold: 365 days. Batch processing (5 funds/batch) to avoid API flooding.
    - **Portfolio X-Ray**: Aggregates stock/sector exposure across all portfolio types with concentration warnings.
    - **Sector Heatmap**: Visual market overview with live data from sector ETFs.
    - **Earnings Calendar**: Displays upcoming earnings dates for portfolio and watchlist stocks.
    - **Tax Center**: Capital gains tax estimator and tax loss harvesting tool, including PMS churn tracking.
    - **Goal-Based Tracking**: Manages financial goals with progress tracking and portfolio linking.
    - **Rebalancing Alerts**: Monitors portfolio allocations against target percentages.
    - **Correlation Matrix**: Visualizes Pearson correlation for equity holdings.
    - **Stress Testing**: Models portfolio impact under historical and custom crash scenarios.
    - **Exit Calendar**: Tracks upcoming events for private investments and PE funds.
    - **Insider Activity Tracker**: Monitors ownership patterns for portfolio stocks.
    - **Audit Trail**: Logs significant user actions.
    - **PDF Reports**: Client-side generation of configurable PDF reports.
    - **AI Insights**: AI-powered portfolio analysis using OpenAI for health checks, decision reviews, opportunity, and risk analysis, with custom Q&A.

## External Dependencies
- **Financial Data APIs**:
    - `yahoo-finance2`: For live market metrics, news, security search, peer recommendations, and FX rates.
    - `Screener.in`: Supplementary data for Indian stocks, particularly for ROCE/ROE/P/E and peer auto-population.
    - `AMFI/mfapi.in`: For mutual fund NAV history, returns, and risk metrics.
    - `Groww API`: For auto-populating mutual fund details (AUM, expense ratio, fund manager, category, etc.) and category ranking/analysis.
- **AI Integrations**:
    - `OpenAI (via Replit AI Integrations)`: Utilized for screenshot parsing with GPT-4o vision and AI-powered portfolio analysis.
- **News Aggregation**:
    - `Google News RSS`: For contextual, company-specific and industry/policy news.
- **Database**:
    - `PostgreSQL`
- **ORM**:
    - `Drizzle ORM`

## Fork-Readiness
- **Personal data removed from seed**: `CANONICAL_ENTITIES` in `server/seed-entities.ts` is now empty. Existing instances retain their entities in the database. Fresh forks start with no personal entities — users create their own via the UI.
- **Workflow auto-syncs schema**: `npm run db:push && npm run dev` ensures fresh forks have database tables created before server starts.
- **Industry reference data preserved**: PMS league table (100 schemes) and PE league table (41 funds) auto-seed on every startup from code, available to all forks.
- **OpenAI integration**: Forked instances need to set up their own Replit AI Integration for AI Insights to work.

## Authentication & Multi-User
- **Auth method**: Username/password with passport-local, crypto.scrypt hashing (Node.js built-in)
- **Sessions**: express-session + connect-pg-simple (PostgreSQL-backed, table: "session", auto-created)
- **Data isolation**: `userId` column on 19 user-scoped tables; all queries filter by `userId` from session
- **Group sharing**: Users can create groups and add other users by username. Group members see each other's data (portfolios, holdings, watchlists, decisions, etc.) alongside their own. Write operations still belong to the creator. Schema: `groups` (id, name, createdBy) and `group_members` (groupId, userId, role). Storage uses `getVisibleUserIds(userId)` to expand single userId to all group member IDs for read queries. Admin role can add/remove members and delete groups; members can view and leave.
- **Shared data**: Companies, mutual_fund_data, pms_industry_schemes, pe_industry_funds, peers remain shared (reference data)
- **Migration**: Disabled — all users start fresh. Legacy null-userId data remains in DB but is invisible (filtered out by userId queries)
- **Auth files**: `server/auth.ts` (passport strategy), `client/src/pages/AuthPage.tsx` (login/register)
- **Key endpoints**: POST /api/register, POST /api/login, POST /api/logout, GET /api/user
- **Group endpoints**: GET/POST /api/groups, GET/POST /api/groups/:id/members, DELETE /api/groups/:id/members/:userId, DELETE /api/groups/:id
- **requireAuth middleware**: Applied to all /api routes except auth endpoints; returns 401 if not authenticated

## Recent Changes
- **PMS League Table Composite Score** (Feb 2026): Default ranking changed from single-metric (Info Ratio SI) to a multi-factor composite score. Weights: Alpha SI (20%), Alpha 1Y (15%), Return 3Y (15%), Sharpe 1Y (12%), Info Ratio SI (12%), Consistency (10%), Return 1Y (10%), Low Volatility (6%). Alpha/return values capped to prevent outlier dominance. Missing metrics treated as zero (penalty for incomplete data). Fund manager person names added to each PMS scheme (displayed below firm name).
- **Portfolio Performance Tracker** (Feb 2026): New "Performance Tracker" tab in MF Decision Engine. Creates trackers from baseline snapshots to compare original vs reconfigured portfolio over time. Run checkpoints that fetch live NAV data to revalue original portfolio at current prices. Side-by-side comparison showing: total value, return %, avg composite score, Sortino ratio, Sharpe ratio, fund counts. Fund-level comparison table shows retained/added/removed funds with original live values vs current portfolio values. Checkpoint history table tracks performance divergence over time with "winner" indicator. Schema: `mfPerformanceTrackers` (baseline snapshot linkage) and `mfPerformanceCheckpoints` (periodic metric snapshots with per-fund JSON data).
- **PMS League Table Expanded to 100** (Feb 2026): PMS league table expanded from 42 to 100 schemes covering ASK, Marcellus, White Oak, Motilal Oswal, Edelweiss, Ambit, DSP, HDFC, SBI, Mirae Asset, Avendus, and many more. Stale scheme cleanup on startup. All entries pass data consistency validation checks.
- **PE League Table with Industry Data** (Feb 2026): PE League Table page at /pe-league-table now populated with 41 India PE/AIF industry funds from public data (SEBI AIF disclosures, industry reports). New `peIndustryFunds` table with comprehensive metrics: TVPI (gross/net), DPI, RVPI, IRR (gross/net), MOIC, PME Alpha, fund size, deployed/realized/unrealized values, portfolio company counts, exits. Seeded on server startup via `pe-seed-data.ts`. Features: ranking by any metric, filtering by category/strategy/vintage year, search, expandable detail rows, J-curve phase indicators, side-by-side comparison (2-5 funds), user's own PE funds highlighted with "In Portfolio" badge. Summary tiles show aggregate statistics including top quartile TVPI.
- **CAS Import** (Feb 2026): NSDL/CDSL Consolidated Account Statement PDF import at /cas-import. Parses password-protected CAS PDFs using pdfjs-dist. Extracts all demat account holdings with ISIN, company name, quantity, market price, value. Auto-classifies DP accounts as Direct/PMS/AIF based on DP name matching (Kotak Securities → Direct, Orbis Financial → PMS, etc.). Supports both NSDL format (face value, qty, price, value columns) and CDSL format (current bal, safekeep bal, pledged bal, market price, value). Users can override classification, rename portfolios, or link to existing portfolios before import. Creates snapshots per DP account. Parser: `server/cas-parser.ts`, Routes: `/api/cas/parse` and `/api/cas/import`.
- **Debt Funds Section** (Feb 2026): Standalone debt fund tracker with `debtFunds` table. CRUD endpoints with Zod validation. Auto-populate from Groww/mfapi APIs (fund details, returns, NAV). Frontend page at /debt-funds with 4 tabs: Holdings (expandable rows with full fund details, credit quality bars, short-term returns), Credit Quality (weighted aggregate distribution + per-fund credit quality table), Rate Sensitivity (interest rate impact simulator with modified duration, per-fund sensitivity, maturity ladder), By Category (category-grouped fund comparison). Summary cards: Total Invested, Current Value, Returns, Weighted Avg YTM, Duration, Maturity.
- **Insurance Policies** (Mar 2026): New `insurancePolicies` DB table for tracking life/health/ULIP policies. Full CRUD via `/api/insurance-policies`. Frontend page at `/insurance-policies` with summary cards (count, current value, sum assured), policy listing with edit/delete, and add form with policy type, premium, sum assured, maturity, nominee fields. CAS parser extracts insurance sections from NSDL PDFs automatically.
- **CAS Import Enhancements** (Mar 2026): MF folios now classified as Debt or Equity using keyword matching; equity MFs → MUTUAL_FUND portfolio, debt MFs → debtFunds table. Insurance policies extracted from CAS PDFs with import checkbox. Frontend shows debt/equity badges per MF scheme, insurance section with toggle, and combined summary footer.
- **CAS Parser Multi-Section Fix** (Mar 2026): Fixed parser to handle CAS PDFs with multiple holder sections (single + joint). Summary table rows now filtered out (prevented cross-matching of DP IDs). DP ID extraction checks current line first (not just next lines). DP deduplication by dpId prevents double-counting. MF folio section scanner finds ALL sections (not just first `findIndex` match). Insurance section scanner also finds all sections. Added detailed parse logging.
- **Dashboard Aggregation** (Mar 2026): Dashboard grand total now includes debt funds and insurance policy values alongside portfolios, private investments, and PE funds. Each appears in the type breakdown and portfolio breakdown.
# Equity Decision Desk

## Overview
Equity Decision Desk is a professional equity portfolio management application designed for serious investors. It streamlines investment decision-making by offering comprehensive tools for managing diverse portfolios, including direct equities, PMS, mutual funds, and private investments. The application provides consolidated views, live financial data integration, in-depth company and fund research, theme-based opportunity exploration, robust watchlist management, and advanced analytical capabilities to optimize investment strategies. Its key capabilities include multi-portfolio management, dynamic dossiers, portfolio dashboards, multi-currency support, and AI-powered insights for portfolio analysis.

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
- **UI/UX Decisions**: Supports multi-portfolio management across various investment types. Features dynamic dossiers for companies and mutual funds with multiple tabs for comprehensive analysis, including peer comparison and automated recommendations. Includes portfolio dashboards with entity breakdowns, top positions, movers, cross-portfolio aggregation, and multi-currency support. Visualizations such as pie charts and NAV line charts are integrated. The dashboard grand total includes debt funds and insurance policy values alongside other investment types.
- **Technical Implementations**:
    - **Entity System & Data Ingestion**: Canonical entities with fuzzy matching and support for Excel, PDF, and screenshot imports.
    - **Ticker Resolution**: Systemic, market-aware ticker auto-resolution with caching for Indian and international markets.
    - **Multi-currency Support**: Comprehensive currency detection, formatting, and live conversion.
    - **Classification & Deduplication**: Dynamic market cap and industry classification, and systemic deduplication for holdings.
    - **Mutual Fund Analysis**: Benchmarking, a composite scoring system (0–5) based on 11 weighted factors for fund quality, guardrails, market regime adjustments, and portfolio analytics. Automated profile population and detail fetching.
    - **Private Investments & Equity**: Dedicated modules for tracking unlisted investments and LP fund commitments with MOIC/IRR/DPI/TVPI calculations, aggregated with FX normalization.
    - **Simulations**: Virtual portfolio system for testing investment themes with live returns tracking.
    - **MF Decision Engine**: Automated mutual fund recommendation engine using a server-side scoring system based on returns, risk, correlation, and cost efficiency, with regime-aware adjustments. Includes a "Performance Tracker" tab for comparing portfolio states over time.
    - **Portfolio X-Ray**: Aggregates stock/sector exposure across all portfolio types with concentration warnings.
    - **Sector Heatmap**: Visual market overview with live data from sector ETFs.
    - **Earnings Calendar**: Displays upcoming earnings dates for portfolio and watchlist stocks.
    - **Tax Center**: Capital gains tax estimator and tax loss harvesting tool.
    - **Goal-Based Tracking**: Manages financial goals with progress tracking and portfolio linking.
    - **Rebalancing Alerts**: Monitors portfolio allocations against target percentages.
    - **Correlation Matrix**: Visualizes Pearson correlation for equity holdings.
    - **Stress Testing**: Models portfolio impact under historical and custom crash scenarios.
    - **Exit Calendar**: Tracks upcoming events for private investments and PE funds.
    - **Insider Activity Tracker**: Monitors ownership patterns for portfolio stocks.
    - **Audit Trail**: Logs significant user actions.
    - **PDF Reports**: Client-side generation of configurable PDF reports.
    - **AI Insights**: AI-powered portfolio analysis for health checks, decision reviews, opportunity, and risk analysis, with custom Q&A.
    - **CAS Import**: Parses NSDL/CDSL Consolidated Account Statement PDFs to extract holdings, classify accounts, and integrate into portfolios, including debt funds, insurance policies, and fixed income instruments.
    - **Debt Funds Section**: Standalone tracker for debt funds with holdings, credit quality analysis, rate sensitivity simulator, and category-grouped comparison.
    - **Insurance Policies**: Module for tracking life, health, and ULIP policies with CRUD operations and summary views.
- **Authentication & Multi-User**: Username/password authentication with `passport-local`, `crypto.scrypt` hashing, and `express-session` with PostgreSQL-backed sessions. Data isolation per user and group sharing functionality allowing users to share data within defined groups.

## External Dependencies
- **Financial Data APIs**:
    - `yahoo-finance2`: For live market metrics, news, security search, peer recommendations, and FX rates.
    - `Screener.in`: Supplementary data for Indian stocks (ROCE/ROE/P/E, peer auto-population).
    - `AMFI/mfapi.in`: For mutual fund NAV history, returns, and risk metrics.
    - `Groww API`: For auto-populating mutual fund details (AUM, expense ratio, fund manager, category) and category ranking/analysis.
- **AI Integrations**:
    - `OpenAI (via Replit AI Integrations)`: For screenshot parsing with GPT-4o vision and AI-powered portfolio analysis.
- **News Aggregation**:
    - `Google News RSS`: For contextual, company-specific and industry/policy news.
- **Database**:
    - `PostgreSQL`
- **ORM**:
    - `Drizzle ORM`

## Recent Changes
- **MF Research Tool** (Apr 2026): `/mf-research` page with two tabs: (1) **Fund Research** — search any fund by name, loads: fund header, returns table (6M/1Y/3Y/5Y/Inception vs benchmark with alpha), risk metrics (Sharpe, Sortino, Std Dev, Max Drawdown), NAV history chart with 1Y/3Y/5Y/ALL range toggle, composite quality score (11-factor engine) with breakdown bars, and portfolio holdings grid. Stale/discontinued funds show an amber notice and still compute historical returns. Inception return now computed as CAGR from first NAV. (2) **Thematic Screener** — type a theme (e.g. "renewable energy", "pharma") and click Run Screener; fetches all matching Direct Plan–Growth funds in parallel, shows a sortable ranked table (1Y/3Y/5Y/Sharpe/Sortino/MaxDD/ER/AUM); click any row to open its full research profile. APIs: `GET /api/mf/research?schemeCode=<code>&fundName=<name>`, `GET /api/mf/screener?q=<theme>&limit=30`. Sidebar: Research section, listed under MF Decision Engine.


- **Portfolio Bridge Analysis** (Apr 2026): New `/bridge` page for comparing two portfolio snapshots across dates. Select any two snapshots (same or different portfolios) and run a bridge analysis to see: new purchases, full exits, added/reduced positions, and pure valuation changes. Features a waterfall chart showing the value bridge from opening to closing, summary cards (Opening → Purchases → Exits → Valuation Change → Closing), and a detailed filterable/sortable holdings table. API: `GET /api/bridge?snapshotA=<id>&snapshotB=<id>`. Frontend: `BridgeAnalysis.tsx`. Sidebar: Analytics section, next to Forensic Analysis.

- **Forensic Accounting Tool** (Apr 2026): New `/forensic` page for analysing earnings quality of any listed Indian company. Pulls P&L, Balance Sheet, and Cash Flow for up to 10 years from Screener.in (consolidated preferred). Computes: (1) **Beneish M-Score** (7-factor fraud-detection model; verdict: clean/gray/manipulator); (2) **Cash Conversion Ratio** (CFO/PAT); (3) **Free Cash Flow** and FCF margin/yield; (4) **Accrual ratio**; (5) **Receivables & Inventory Days** trend; (6) **Debt-to-Equity**; (7) **Other Income as % of PAT**; (8) **Revenue/PAT/CFO growth YoY**. Automated red flag engine with severity ratings (high/medium). Charts: PAT vs CFO vs FCF bar+line chart; receivables/inventory days trend. Collapsible raw P&L, Balance Sheet, and Cash Flow tables. API: `GET /api/forensic/:ticker`. Frontend: `ForensicAnalysis.tsx`. Cached 1 hour. Sidebar: Analytics section, next to Stock Forecasting.


- **Stock Price Forecasting Tool** (Mar 2026): New `/forecast` page with earnings-restoration fundamental model. Parses Screener.in consolidated P&L (Sales, Net Profit, EPS, OPM) via HTML scraping. Fits log-linear regression on positive EPS years, detects disrupted years (actual < 70% of trend or negative), projects 3 years forward. Generates Bear (×0.8 PE) / Base (×current PE) / Bull (×1.25 PE) price targets. Visualizes historical EPS with disruption highlighting, trend overlay, and projected bars; revenue/profit chart; PE sensitivity table. API: `GET /api/forecast/:ticker`. Frontend: `ForecastTool.tsx` in Analytics section of sidebar.

- **MF Decision Engine — Fund Manager History & Performance** (Mar 2026): (1) `fundManager` and `managerSince` fields added to `FundInput` and `FundScore` — populated from Groww API during engine run with fallback to DB. Shown as blue sub-line below fund name in all three table views (Compare & Switch, Top 20 Market, Score Breakdown). (2) Full `managerHistory` (all past managers with start/end years) added to `FundScore` — fetched from `mfManagerHistory` DB after engine completes; rendered as a colored timeline in the expanded holdings panel when a fund row is clicked. Current manager highlighted in green; past managers shown in muted style. (3) Engine timeout increased from 2 min → 5 min for both portfolio and top-market endpoints. (4) Redundant second `fetchNavHistory` call in the engine now uses `retries=0` (cache hit). (5) NAV cache TTL extended from 30 min → 4 hours, reducing cold-fetch frequency between runs.

- **Fund Manager History** (Mar 2026): New `mfManagerHistory` DB table tracking manager tenure per fund (companyId FK, managerName, startDate, endDate, isCurrent, source, notes). Auto-populated from Groww API (parses `fund_manager_since`, `fund_managers[].managing_since`, co-managers array) whenever "Fetch Fund Details" or bulk MF refresh runs — detects manager changes and automatically marks old entries as ended. Full CRUD API at `/api/mf-manager-history/:companyId` (GET/POST/DELETE). UI card in MF Dossier → Profile tab below the 2-column grid: shows timeline with current manager highlighted in green, tenure duration, Groww/manual source badge, and "Add Entry" dialog for manual historical entries.

- **CAS Parser & AI Integration Overhaul** (Mar 2026): (1) `cleanEquityName()` function added to `cas-parser.ts` — strips "EQUITY SHARES", "F.V. RS.", "- EQ", face value references, date patterns from both NSDL and CDSL equity holding names with fallback safety. (2) AI Insights context (`ai-insights.ts`) now includes Debt Funds (fund name, category, YTM, duration, 1Y return, gain%), Fixed Income (instrument type, coupon, maturity, credit rating), and Insurance Policies (sum assured, fund value, maturity) — all with totals. Holdings per portfolio expanded from top-5 to top-10. System prompt and analysis prompts updated to cover the full asset mix. (3) Post-CAS-import: `fixGarbledEquityHoldingNames()` now fires immediately (non-blocking) after every CAS import in addition to at startup, so equity names are resolved via Yahoo Finance right away.
- **Fixed Income Page** (Mar 2026): New `fixedIncomeHoldings` DB table and `/fixed-income` page for tracking corporate bonds, government securities, SGBs, NCDs, and other instruments. Full CRUD via `/api/fixed-income`. Frontend shows summary cards, grouped holdings by type with coupon/maturity/rating, and allocation breakdown. Sidebar entry under Portfolios. CAS import saves fixed income to this table (not as a portfolio). Dashboard aggregation includes fixed income. CAS clear-all deletes CAS-imported fixed income entries. Parser fix: INF-prefixed ISINs in fixed income sections reset sectionType to prevent MF misclassification.
- **CAS Parser Grand Total Fix** (Mar 2026): Fixed 3 parsing bugs that caused ₹1.05 Cr under-count in Pranay's CAS. (1) Combined folio+units PDF text items (`"91020562141 4,89,410.1"`) now correctly split into folio number and units. (2) `sectionType` and `currentDpIdx` now reset to null/-1 when SOA "Mutual Fund Folios (F)" section header is encountered, preventing demat DP accounts from capturing SOA folio entries as their holdings. (3) Removed ISIN-based deduplication between SOA folios and demat MF holdings — same ISIN can legitimately exist in both demat form and SOA folio form as separate holdings. Parser now tallies ₹10,65,49,497 matching the CAS grand total exactly.
- **CAS Import UX Overhaul** (Mar 2026): CasImport.tsx fully rewritten — single-step parse+import (one button press). No preview/confirmation step. Shows informational card explaining MF→equity vs debt classification, and a post-import success card with per-category breakdown and "Go to Dashboard" button. Removed stale checkbox/toggle UI. Dashboard query invalidation fixed to use `["dashboard"]` key (matching what Dashboard.tsx subscribes to). Clear All CAS Imports also invalidates `["dashboard"]` key.
# Equity Decision Desk

## Overview
Equity Decision Desk is a professional equity portfolio management application designed for serious investors. It offers comprehensive tools for managing diverse investment portfolios, including direct equities, PMS, mutual funds, and private investments. The application integrates live financial data, supports in-depth company research through dynamic dossiers, facilitates theme-based opportunity exploration, and provides robust watchlist management. Its core purpose is to streamline the investment decision-making process, provide a consolidated view of holdings across various entities, and offer deep analytical capabilities to optimize investment strategies.

## User Preferences
- Professional financial aesthetic with data density and clarity
- Inter/JetBrains Mono fonts
- Dark sidebar navigation
- NSE tickers use .NS suffix for Yahoo Finance (e.g., RELIANCE.NS)
- Entity short names: Cellular, Cosmos, Cabernet, Astec Crop Care
- Yahoo Finance data cached with 5-minute staleTime

## System Architecture
- **Frontend**: React, Vite, TypeScript, Tailwind CSS, shadcn/ui for a modern, responsive, and data-rich user interface.
- **Backend**: Express.js with TypeScript, providing a robust API layer.
- **Database**: PostgreSQL, managed with Drizzle ORM for type-safe and efficient data interactions.
- **State Management**: TanStack Query (react-query) for effective data fetching, caching, and synchronization.
- **UI/UX Decisions**:
    - Multi-portfolio system supporting various investment types (Direct Equity, PMS, Mutual Funds, Private Investments, Private Equity).
    - Dynamic company dossiers with 6 tabs (Metrics, Peers, News, Notes/Thesis, Catalysts, Journal) and Mutual Fund dossiers with 6 tabs (Performance, Profile, Compare, Risk, Notes, Journal) for comprehensive analysis. Compare tab enables peer fund search, side-by-side returns/risk comparison, and automated stay/switch recommendations.
    - Portfolio dashboards include entity breakdown, top positions, and movers, with cross-portfolio aggregation and multi-currency support with live FX conversion.
    - Visualizations such as pie charts for market cap and industry classification, and NAV line charts for mutual funds.
    - Clickable company names in holdings tables navigate to detailed research pages.
- **Technical Implementations**:
    - **Entity System**: Canonical entities with fuzzy matching for aliases (e.g., Cellular Family Trust).
    - **Data Ingestion**: Support for Excel, PDF, and screenshot imports for holdings, with intelligent parsing and entity resolution.
    - **Ticker Resolution**: Systemic, market-aware ticker auto-resolution with retry logic and caching, handling both Indian (.NS, .BO) and international markets, including specific suffixing and search strategies.
    - **Non-researchable Item Filtering**: Automatic detection and filtering of items like ELNs, cash, and structured products from research and analytical views while maintaining their presence in portfolio holdings for valuation.
    - **Multi-currency Support**: Comprehensive currency detection, formatting, and live conversion for portfolios spanning different markets (INR, USD, EUR, GBP, SGD).
    - **Classification**: Dynamic market cap and industry classification using Yahoo Finance data, adaptable for different market thresholds.
    - **Deduplication**: Systemic deduplication for holdings during snapshot confirmation to prevent redundant entries.
    - **Benchmark Comparison**: All mutual fund returns (6M, 1Y, 3Y, 5Y, Since Inception) compared against NIFTY 500 TRI using Motilal Oswal Nifty 500 Index Fund (AMFI: 147625) as proxy, with 1-hour cached benchmark data and per-fund alpha (α) display.
    - **Fund Quality Assessment**: Composite scoring system (0-100) for mutual funds computed from alpha generation (35%), risk management (20%), consistency (20%), and downside protection (25%). Includes letter grading (A-F), automated strengths/watchouts, KPI tiles (Sharpe, Sortino, Volatility, Max Drawdown, Alpha), and benchmark comparison table with verdicts. Sortino ratio computed server-side from daily returns.
    - **Profile Auto-Population**: Sub-category derived from SEBI category string, investment style inferred from category/scheme name keywords, benchmark defaulted to "Nifty 500 TRI". Manual edits always take priority over derived values.
    - **Fund Details Auto-Fetch**: AUM, expense ratio, exit load, fund manager, benchmark, category, sub-category, and launch date auto-populated from Groww API (via entity search → scheme details). Data cached for 1 hour. Auto-triggers on dossier open when fields are missing. Manual edits always take priority.
    - **Category Ranking Auto-Fetch**: Category ranking (1Y/3Y/5Y rank within category) and analysis (strengths/watchouts) auto-populated from Groww API stats and analysis fields. Displayed in Category Ranking & Outlook section with color-coded formatting. Bulk refresh also auto-populates Groww data for all funds missing ranking.
    - **Private Investments**: Dedicated section for unlisted, pre-IPO, and startup investments. Uses standalone `privateInvestments` table (not portfolio-based snapshots). Supports manual entry of company name, entity, investment date, amount, current valuation, stake %, instrument type (Equity/CCPS/CCD/SAFE/Convertible Note), stage (Seed through Pre-IPO), status (Active/Partially Exited/Exited/Written Off), exit tracking, MOIC/IRR auto-calculation, and notes. Summary cards show total invested, current value, overall MOIC, and exits. Investments grouped by entity. Dashboard aggregation includes PI values with FX normalization to INR.
    - **Private Equity**: LP fund commitment tracking using standalone `privateEquityFunds` table. Tracks fund name, manager/GP, strategy (Buyout/Growth/VC/etc.), vintage year, committed capital, called capital, distributions, NAV, and fund-reported IRR. Auto-computes DPI (distributions/called), TVPI ((distributions+NAV)/called), and RVPI (NAV/called). Summary cards show total committed, called/NAV, TVPI/DPI, and uncalled capital. Funds grouped by entity with status filters (Active/Fully Realized/Partially Realized/Committed). Dashboard aggregation includes PE NAV with FX normalization to INR.
    - **Simulations**: Virtual/paper portfolio system for testing investment themes without real money. Uses standalone `simulationPortfolios` and `simulationHoldings` tables. Create themed portfolios (AI, Clean Energy, EV, etc.), add stocks with buy price/quantity/date, and track live returns via Yahoo Finance. Detail page shows per-holding P&L, live prices, day change, and portfolio-level summary cards (invested, current value, total P&L, return %). Stock search with Yahoo Finance auto-resolution. Holdings default to portfolio currency.
    - **MF Portfolio Snapshots**: Save MF portfolio state at specific dates for temporal tracking. Uses standalone `mfPortfolioSnapshots` and `mfSnapshotFunds` tables. Captures all fund scores, decisions, returns, alpha, and risk metrics at point-in-time. Supports snapshot comparison showing added/removed/changed funds with score deltas. Integrated as 4th tab in MF Decision Engine page. Save from Portfolio Analysis results, expand to view full fund detail, compare any two snapshots side-by-side.
    - **PMS Real IRR Tracker**: Performance & Tax tracking for PMS portfolios. Uses `pmsCashFlows` table to record investments, withdrawals, tax payments, and distributions per PMS. XIRR calculation (Newton-Raphson solver in server/xirr.ts) computes Stated IRR (pre-tax, excluding tax outflows) and Real IRR (post-tax, including tax payments as negative cash flows). Terminal cash flow uses latest snapshot's asOfDate. Shows tax drag (stated minus real IRR). Accessible via "Performance & Tax" toggle on each PMS detail page.
    - **MF Decision Engine**: Automated mutual fund buy/sell/hold/reduce recommendation engine. Server-side scoring (server/mf-decision-engine.ts) evaluates each fund on 6 dimensions: Returns (30% — benchmark-relative alpha blending 40% 5Y + 30% 3Y alpha + 20% rolling consistency + 10% absolute CAGR), Sortino ratio (25%), Sharpe ratio (15%), Max Drawdown (15%), Portfolio Correlation (10%), and Cost Efficiency (5%). Includes automatic market regime detection (Bull/Late-cycle/Correcting/Bear/Range-bound) using Nifty 500 TRI data with 50/200-DMA analysis. Guardrails: if Return Score ≤ 2.0 → capped at 3.0; if Sortino < 0.7 AND Return Score < 3.0 → capped at 2.8. Decisions: BUY/ADD (≥4.0), HOLD/ACCUMULATE (3.4-3.99), HOLD/WATCH (3.0-3.39), REDUCE (2.6-2.99), SELL/REPLACE (<2.6). Regime-aware adjustments penalise/reward aggressive vs defensive funds. Cross-fund correlation matrix computed from NAV history. Frontend page at /mf-decision-engine with score breakdowns, decision tables, benchmark returns, and portfolio summary.
    - **Portfolio X-Ray**: Aggregate stock/sector exposure across all portfolio types (Direct Equity, PMS, Foreign Stocks, MF). Shows total positions, concentration warnings (>10%), By Stock/By Sector/By Asset Class tabs with pie charts and tables. Frontend page at /portfolio-xray.
    - **Sector Heatmap**: Visual market overview showing 16 Indian market sectors as color-coded tiles (green=positive, red=negative). Fetches live data from Yahoo Finance sector ETFs. Shows day change and week change with toggle. Click sector to see user's holdings in that sector. Frontend page at /sector-heatmap.
    - **Earnings Calendar**: Upcoming results dates for stocks in portfolios and watchlist. Fetches from Yahoo Finance calendarEvents. Grouped by date with relative timestamps. Filter tabs: All, This Week, This Month, Upcoming. Frontend page at /earnings-calendar.
    - **Tax Center**: Combined Capital Gains Tax Estimator and Tax Loss Harvesting. Tab 1: STCG (20%) / LTCG (12.5% above ₹1.25L exemption) estimation with per-position breakdown. Tab 2: Unrealized loss identification sorted by magnitude with potential tax savings. FY selector. Frontend page at /tax-center.
    - **Goal-Based Tracking**: Financial goal CRUD with target amounts, dates, categories (Retirement/Education/House/etc.), priority levels, and portfolio linking. Auto-calculates current amount from linked portfolios. Progress bars with color-coded status (on track/behind/overdue). Uses `goals` table. Frontend page at /goals.
    - **Rebalancing Alerts**: Set target allocation percentages by dimension (Asset Class/Sector/Market Cap/Geography) with drift threshold detection. Shows actual vs target with color-coded drift bars. Uses `rebalanceTargets` table. Frontend page at /rebalancing.
    - **Correlation Matrix**: Pearson correlation heatmap of top 12 equity holdings using 6 months of daily returns from Yahoo Finance. Color scale from dark red (+1.0) to white (0.0) to dark blue (-1.0). Shows diversification score and highly correlated pairs. Frontend page at /correlation-matrix.
    - **Stress Testing**: Portfolio impact modeling under 5 historical crash scenarios (COVID-19, GFC 2008, Demonetization, IL&FS/NBFC, Dot-com) plus custom scenarios. Sector-specific and market-cap-specific shocks with recovery timeline estimates. Frontend page at /stress-test.
    - **Exit Calendar**: Timeline of upcoming events for private investments and PE funds. Tracks lock-in expiry, IPO/exit dates, fund maturity. Color-coded by urgency (green >6mo, amber 1-6mo, red <1mo). Frontend page at /exit-calendar.
    - **Insider Activity Tracker**: Ownership patterns for portfolio stocks using Yahoo Finance majorHoldersBreakdown. Shows promoter %, institutional %, float %, insider/institution counts. Bullish/Watch signal badges. Frontend page at /insider-activity.
    - **Audit Trail**: Comprehensive action logging using `auditEvents` table. Auto-logs goal CRUD operations. Filterable by entity type, action, and search text. Color-coded action badges with relative timestamps. Frontend page at /audit-trail.
    - **PDF Reports**: Client-side report generation with browser print-to-PDF. Configurable sections (Portfolio Overview, Holdings, Performance, Sector, Goals). Print-friendly CSS with page breaks. Report history in localStorage. Frontend page at /reports.

## External Dependencies
- **Financial Data APIs**:
    - `yahoo-finance2`: For live market metrics (P/E, ROE, margins, etc.), news, security search, peer recommendations, and FX rates.
    - `Screener.in`: Supplementary data source for Indian stocks, particularly for filling gaps in ROCE/ROE/P/E for small-caps and for peer auto-population.
    - `AMFI/mfapi.in`: For mutual fund NAV history, return calculations, and risk metrics.
    - `Groww API`: For auto-populating mutual fund details (AUM, expense ratio, exit load, fund manager, benchmark, category). Uses entity search + scheme details endpoints. Also provides category ranking (1Y/3Y/5Y), analysis (pros/cons), and fund portfolio holdings (stock names, sectors, allocation %). Holdings cached for 6 hours.
- **AI Integrations**:
    - `OpenAI (via Replit AI Integrations)`: Utilized for screenshot parsing with GPT-4o vision to extract holdings data from images.
- **News Aggregation**:
    - `Google News RSS`: For contextual company-specific and industry/policy news, replacing generic Yahoo Finance news for enhanced relevance.
- **Database**:
    - `PostgreSQL`: Primary data storage.
- **ORM**:
    - `Drizzle ORM`: For interacting with PostgreSQL.
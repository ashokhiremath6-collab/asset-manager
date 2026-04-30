# Equity Decision Desk

## Overview
Equity Decision Desk is a professional equity portfolio management application designed for serious investors. It offers comprehensive tools for managing diverse portfolios, including direct equities, PMS, mutual funds, and private investments. The application provides consolidated views, live financial data integration, in-depth company and fund research, theme-based opportunity exploration, robust watchlist management, and advanced analytical capabilities to optimize investment strategies. Key capabilities include multi-portfolio management, dynamic dossiers, portfolio dashboards, multi-currency support, and AI-powered insights for portfolio analysis. The project aims to streamline investment decision-making and provide a competitive edge in portfolio management.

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
    - **Mutual Fund Analysis**: Benchmarking, a composite scoring system (0–5) based on 11 weighted factors, guardrails, market regime adjustments, and portfolio analytics.
    - **Private Investments & Equity**: Modules for tracking unlisted investments and LP fund commitments with MOIC/IRR/DPI/TVPI calculations.
    - **Simulations**: Virtual portfolio system for testing investment themes.
    - **MF Decision Engine**: Automated mutual fund recommendation engine using a server-side scoring system based on returns, risk, correlation, and cost efficiency, with regime-aware adjustments.
    - **Portfolio X-Ray**: Aggregates stock/sector exposure across all portfolio types with concentration warnings.
    - **Sector Heatmap**: Visual market overview with live data from sector ETFs.
    - **Earnings Calendar**: Displays upcoming earnings dates for portfolio and watchlist stocks.
    - **Tax Center**: Capital gains tax estimator and tax loss harvesting tool.
    - **Goal-Based Tracking**: Manages financial goals with progress tracking.
    - **Rebalancing Alerts**: Monitors portfolio allocations against target percentages.
    - **Correlation Matrix**: Visualizes Pearson correlation for equity holdings.
    - **Stress Testing**: Models portfolio impact under historical and custom crash scenarios.
    - **Exit Calendar**: Tracks upcoming events for private investments and PE funds.
    - **Insider Activity Tracker**: Monitors ownership patterns for portfolio stocks.
    - **Audit Trail**: Logs significant user actions.
    - **PDF Reports**: Client-side generation of configurable PDF reports.
    - **AI Insights**: AI-powered portfolio analysis for health checks, decision reviews, opportunity, and risk analysis, with custom Q&A.
    - **CAS Import**: Parses NSDL/CDSL Consolidated Account Statement PDFs to extract holdings and integrate into portfolios, including debt funds, insurance policies, and fixed income instruments.
    - **Debt Funds Section**: Standalone tracker for debt funds with holdings, credit quality analysis, rate sensitivity simulator, and category-grouped comparison.
    - **Insurance Policies**: Module for tracking life, health, and and ULIP policies with CRUD operations and summary views.
    - **ETF Research Tool**: Provides research capabilities for globally-listed ETFs, including fund header, key stats, performance returns, price history, sector allocation, and top holdings.
    - **MF Research Tool**: Offers fund research by name with returns, risk metrics, NAV history, quality score, and holdings. Also includes a thematic screener to identify funds based on specific themes.
    - **Portfolio Bridge Analysis**: Compares two portfolio snapshots to identify new purchases, exits, position changes, and valuation changes.
    - **Forensic Accounting Tool**: Analyzes earnings quality of Indian companies using Beneish M-Score, cash conversion ratio, FCF, accrual ratio, and other financial metrics.
    - **Stock Price Forecasting Tool**: Provides earnings-restoration fundamental model for price forecasting with Bear/Base/Bull price targets.
    - **Fixed Income Page**: Tracks corporate bonds, government securities, SGBs, NCDs, and other fixed income instruments.
- **Authentication & Multi-User**: Username/password authentication with `passport-local`, `crypto.scrypt` hashing, and `express-session` with PostgreSQL-backed sessions. Data isolation per user and group sharing functionality.

## External Dependencies
- **Financial Data APIs**:
    - `yahoo-finance2`: For live market metrics, news, security search, peer recommendations, and FX rates.
    - `Screener.in`: Supplementary data for Indian stocks (ROCE/ROE/P/E, peer auto-population).
    - `AMFI/mfapi.in`: For mutual fund NAV history, returns, and risk metrics.
    - `Groww API`: For auto-populating mutual fund details and category ranking/analysis.
- **AI Integrations**:
    - `OpenAI (via Replit AI Integrations)`: For screenshot parsing with GPT-4o vision and AI-powered portfolio analysis.
- **News Aggregation**:
    - `Google News RSS`: For contextual, company-specific and industry/policy news.
- **Database**:
    - `PostgreSQL`
- **ORM**:
    - `Drizzle ORM`
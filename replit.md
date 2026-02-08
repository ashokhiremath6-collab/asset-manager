# Equity Decision Desk

## Overview
Professional equity portfolio management application for serious investors. Supports Excel import, entity mapping, investment research with live financial data (Yahoo Finance), company dossiers, decision journal, theme-based opportunity exploration, and watchlist management.

## Architecture
- **Frontend**: React + Vite + TypeScript + Tailwind + shadcn/ui
- **Backend**: Express.js + TypeScript
- **Database**: PostgreSQL with Drizzle ORM
- **Financial Data**: yahoo-finance2 (live metrics, news, search) + Screener.in (supplementary Indian stock data)
- **State Management**: TanStack Query (react-query)

## Key Features
- **Portfolio Tree**: Multi-portfolio system supporting Direct Equity, PMS, Mutual Funds, Private Investments, Private Equity
- **PMS Management**: Create named PMS portfolios with manager/market/currency, import Excel holdings, full valuation/metrics/classification
- **Portfolio Dashboard**: Import Excel holdings, entity breakdown, top positions, movers
- **Entity System**: Canonical entities (Cellular Family Trust, Cosmos Family Trust, Cabernet Trading and Advisors LLP, Astec Crop Care Pvt Ltd) with fuzzy matching aliases
- **Research/Dossier**: 6-tab company analysis (Metrics, Peers, News, Notes/Thesis, Catalysts, Journal)
- **Live Financial Data**: Yahoo Finance integration for metrics (P/E, ROE, margins, etc.), news, security search
- **Peer Comparisons**: Add peers with tickers, side-by-side comps table with fetched fundamentals
- **Decision Journal**: Track decisions (Watch/Initiate/Add/Trim/Exit) with confidence, sizing, pre-mortem
- **Themes**: Explore investment themes with geography, companies, sources
- **Watchlist**: Track companies with entry conditions, tags, alerts

## File Structure
- `shared/schema.ts` — Drizzle ORM schema (all tables)
- `server/routes.ts` — API routes
- `server/storage.ts` — Database operations (IStorage interface)
- `server/financial-data.ts` — Yahoo Finance integration
- `server/excel-parser.ts` — Excel file parsing with entity resolution
- `server/seed-entities.ts` — Canonical entity seeding
- `client/src/pages/` — React pages (Dashboard, Portfolio, PMS, PMSDetail, Research, Decisions, Watchlist, Themes)
- `client/src/lib/api.ts` — Frontend API client
- `client/src/lib/entity-utils.ts` — Entity short-name display mappings

## User Preferences
- Professional financial aesthetic with data density and clarity
- Inter/JetBrains Mono fonts
- Dark sidebar navigation
- NSE tickers use .NS suffix for Yahoo Finance (e.g., RELIANCE.NS)
- Entity short names: Cellular, Cosmos, Cabernet, Astec Crop Care
- Yahoo Finance data cached with 5-minute staleTime

## Recent Changes
- 2026-02-07: Fixed 4 wrong Yahoo Finance tickers (BOROSIL→BOROLTD, DRAGEYE→526783.BO, EIKOEQ→540204.BO, FAZETHREE→FAZE3Q)
- 2026-02-07: Added sectoral PE mapping (SECTOR_PE_MAP) with NSE sector index PE ratios for valuation comparison
- 2026-02-07: Added Sect. P/E column to Research valuation table with color-coded stock vs sector PE comparison
- 2026-02-07: Renamed toNseTicker→toYahooTicker to support both .NS and .BO suffixed tickers
- 2026-02-07: Added Screener.in scraping utility (getScreenerData) for future use
- 2026-02-07: Rebuilt Research page with comprehensive CompanyDossier component (6 tabs: Metrics, Peers, News, Notes, Catalysts, Journal)
- 2026-02-07: Added financial data API routes (metrics, news, peers, peer-comps)
- 2026-02-07: Replaced mock search with Yahoo Finance live search
- 2026-02-07: Added peers CRUD (create, list, delete) with comps table
- 2026-02-07: Fixed Excel import sparse array handling and entity matching
- 2026-02-07: Fixed BSE ticker formats (DRAGARWQ.BO, EIKO.BO) for full valuation data
- 2026-02-07: Added ROCE calculation (EBIT/Capital Employed) from Yahoo Finance financials
- 2026-02-07: Integrated Screener.in as supplementary data source (fills ROCE/ROE/P/E gaps for Indian small-caps)
- 2026-02-07: Added Screener.in consolidated→standalone fallback for ROCE when consolidated page has empty values
- 2026-02-07: Added batch concurrency control (5 at a time) for bulk metrics to prevent Screener.in rate limiting
- 2026-02-07: Achieved 26/26 companies with ROCE and ROE data (Screener fills gaps for Siemens, Electrotherm, Fino, GMR, South Indian Bank)
- 2026-02-07: Added Screener.in peer auto-population with "Load from Screener" button in Peers tab
- 2026-02-07: Replaced generic Yahoo Finance news with Google News RSS for contextual company-specific and industry/policy news
- 2026-02-07: News tab now shows two-column layout: Company News (company-specific) + Industry & Policy (sector trends, regulatory developments)
- 2026-02-08: Added Market Cap classification tab to Portfolio (Large/Mid/Small Cap with pie chart, sector breakdown, stock table)
- 2026-02-08: Added Industry classification tab to Portfolio with Yahoo Finance assetProfile data (sector pie chart, industry bar chart, expandable industry groups)
- 2026-02-08: Added getMultipleStockProfiles() for batch Yahoo Finance industry/sector fetching
- 2026-02-08: Fixed classification endpoint to resolve company names to tickers via getCompanyTickerMap()
- 2026-02-08: Implemented systemic ticker auto-resolution: when Yahoo Finance returns "Quote not found", automatically searches for correct symbol via Yahoo search API and retries with in-memory caching
- 2026-02-08: resolveYahooTicker() tries multiple search queries (company name without suffix, full name, raw ticker) and prefers NSE over BSE results
- 2026-02-08: fetchYahooQuoteSummary() wraps all Yahoo Finance calls with automatic retry logic, used by getStockMetrics and getMultipleStockProfiles
- 2026-02-08: All endpoints (theme financials, classification, company metrics) pass company names through for better auto-resolution
- 2026-02-08: Added Portfolio Tree with portfolios table (type: DIRECT_EQUITY, PMS, MUTUAL_FUND, PRIVATE_INVESTMENT, PRIVATE_EQUITY)
- 2026-02-08: Added portfolioId to snapshots table, seeded default Direct Equity portfolio with existing snapshots
- 2026-02-08: Built PMS section: create/manage named PMS portfolios with manager/market/currency, import Excel holdings
- 2026-02-08: Updated sidebar with collapsible Portfolios tree showing Direct Equity, PMS (with sub-items), and placeholder sections
- 2026-02-08: PMS Detail page reuses Portfolio component with portfolioId scoping for full valuation/metrics/classification support
- 2026-02-08: Market/currency fields on portfolios support overseas stocks (US, Global markets; USD, EUR, GBP currencies)
- 2026-02-08: Added PDF import support: pdf-parse extracts text, converts to standardized XLSX buffer, then runs through existing Excel parser
- 2026-02-08: PDF parser uses header keyword detection with fallback heuristic extraction; outputs headers matching Excel parser expectations
- 2026-02-08: Rebuilt PDF parser with serial-number-line detection (isSerialNumberLine) for multi-line company name stitching
- 2026-02-08: PDF parser extracts entity info (CELLULAR FAMILY TRUST) from preamble, returned separately for portfolio-level use
- 2026-02-08: PMS holdings view: no entity column, no needs-review filter, clean table with all financial columns + totals row
- 2026-02-08: Company names in portfolio holdings are clickable → navigates to Research page with auto-select
- 2026-02-08: Research page accepts ?company=NAME query parameter for deep-linking from portfolio holdings
- 2026-02-08: Snapshot confirm route seeds companies from holdings (seedCompaniesFromHoldings) so PMS companies appear in Research
- 2026-02-08: Cash handling in PDF parser: treated as holding with quantity=1, proper value mapping
- 2026-02-08: Research page now has portfolio-based tabs: All, Direct Equity, each PMS by name (with company counts)
- 2026-02-08: Added /api/companies/by-portfolio endpoint grouping companies by portfolio via holdings→snapshots→portfolios join
- 2026-02-08: Tab ordering system: Direct Equity → PMS (alphabetical) → Mutual Funds → Private Inv → Private Equity
- 2026-02-08: ValuationTable extracted as reusable component with independent filtering/sorting per tab
- 2026-02-08: Company resolution uses name, ticker, and normalized suffix matching for robust portfolio grouping
- 2026-02-08: Added entityId field to portfolios table linking PMS portfolios to investing entities (Cellular, Ashok Hiremath, Chitra, Cabernet, Cosmos, Astec)
- 2026-02-08: PMS creation form includes entity selector dropdown (required field); PMS card shows entity name below PMS name
- 2026-02-08: PMS detail page header displays "PMS Name — Entity Name" format
- 2026-02-08: Sidebar PMS sub-items show "PMS Name · Entity Name" for quick identification
- 2026-02-08: API enriches portfolio responses with entityName from joined entity data
- 2026-02-08: Added panNumber field to entities for PAN-based PDF auto-unlock; PAN stripped from API responses
- 2026-02-08: Fixed classification for PMS portfolios: dynamic ticker resolution via Yahoo search + TICKER_MAP fallback for known companies
- 2026-02-08: resolveYahooTicker improved with NSE-targeted queries, title-case conversion for ALL-CAPS names, direct .NS suffix attempts
- 2026-02-08: Classification endpoint resolves and persists tickers to companies table for faster subsequent requests
- 2026-02-08: Added 27 PMS company name→ticker mappings to TICKER_MAP (HDFC Bank, SBI, L&T, Bharti Airtel, etc.)
- 2026-02-08: Dashboard aggregates across ALL portfolios: grand total (₹66.99 Cr), portfolio breakdown by type (Direct Equity + PMS), per-portfolio values with dates
- 2026-02-08: Top 10 positions and biggest movers now cross-portfolio with portfolio name context
- 2026-02-08: Dashboard UI shows type breakdown color bar, per-portfolio list with percentages, entity concentration pie chart
- 2026-02-08: Made financial-data layer market-aware: toYahooTicker/resolveYahooTicker skip .NS for US stocks, search NYSE/NASDAQ, skip Screener.in for non-Indian
- 2026-02-08: Added classifyMarketCap() with USD ($10B/$2B) vs INR (20k Cr/5k Cr) thresholds; detectMarket/isIndianTicker helpers
- 2026-02-08: News fetching market-aware: US stocks use en-US locale and US-specific search terms in Google News RSS
- 2026-02-08: All routes thread market context: bulk-metrics, auto-resolve, classification, company metrics/news endpoints
- 2026-02-08: Created shared formatCurrency/formatCurrencyPlain/formatMarketCap utilities in client/src/lib/utils.ts
- 2026-02-08: Added Foreign Stocks section: FOREIGN_STOCKS portfolio type with ForeignStocks.tsx and ForeignStocksDetail.tsx pages
- 2026-02-08: Foreign Stocks sidebar entry with expandable sub-items (like PMS), defaults to US market/USD currency
- 2026-02-08: Foreign Stocks creation supports US/UK/Europe/Global markets with USD/EUR/GBP currencies, optional entity and broker fields
- 2026-02-08: Research page includes Foreign Stocks tab with sub-tabs per portfolio, full valuation/classification support
- 2026-02-08: Dashboard includes Foreign Stocks in type color mapping for portfolio breakdown
- 2026-02-08: Added screenshot import: GPT-4o vision extracts holdings data from PNG/JPG/WEBP images into structured format
- 2026-02-08: Screenshot parser (server/screenshot-parser.ts) uses OpenAI via Replit AI Integrations for zero-config vision API
- 2026-02-08: Upload route auto-detects image files by mimetype/extension, routes to AI parser, returns same preview format as Excel/PDF
- 2026-02-08: Portfolio upload UI accepts .png/.jpg/.jpeg/.webp files alongside Excel/PDF; labels upload type as "Screenshot"
- 2026-02-08: File upload limit increased to 20MB to accommodate high-resolution screenshots
- 2026-02-08: Added ELN/structured product detection: isELN() and isNonResearchable() utilities in seed-entities.ts
- 2026-02-08: ELN detection patterns: ELN, Equity Linked Note, Structured Note/Product, Debenture, NCD, Bond
- 2026-02-08: Non-researchable items (ELN/Cash/Liquid) filtered from: company seeding, bulk-metrics, by-portfolio, classification, auto-resolve, companies list
- 2026-02-08: Research page won't show ELNs; portfolio holdings table still shows ELN value for tracking
- 2026-02-08: Multi-currency support: INR (₹/Cr/L), USD ($/$M/$B), EUR (€), GBP (£) with detectCurrencyFromMarket/detectCurrencyFromTicker
- 2026-02-08: Replaced all local formatINR/formatMCap across Dashboard, Portfolio, Research with shared currency-aware formatters
- 2026-02-08: Dashboard portfolio breakdown includes currency/market per portfolio for correct per-line formatting
- 2026-02-08: Replaced Entity column with Sector column in portfolio holdings table (all portfolio types)
- 2026-02-08: Added dynamic sector filter dropdown with per-sector holding counts, replaces entity filter
- 2026-02-08: Added ConfirmDialog for snapshot deletion with confirmation prompt
- 2026-02-08: Multi-screenshot upload: accepts up to 10 images, consolidates with compound-key deduplication
- 2026-02-08: Screenshot parser handles DBS Treasures format: extracts issuer names, ignores custodian info
- 2026-02-08: Yahoo Finance recommendedSymbols API replaces Screener.in for peer auto-detection (works all markets)
- 2026-02-08: Systemic deduplication in snapshot confirm route: normalized name+entity+quantity key prevents duplicate holdings
- 2026-02-08: Added SGD currency support: S$ symbol, ForeignStocks creation dropdown, all format functions
- 2026-02-08: Live FX conversion on Dashboard: Yahoo Finance exchange rates (SGDINR=X etc.) with 30-min cache + fallback rates
- 2026-02-08: Dashboard grand total, type breakdown, and entity breakdown all use INR-converted values for cross-currency portfolios
- 2026-02-08: Foreign portfolio rows show native currency value + INR equivalent + FX rate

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
- **Number formatting standard (app-wide)**: Monetary AMOUNTS (invested, current value, totals, gain/loss, market value, corpus value, AUM, market cap, contributions) display as WHOLE NUMBERS with NO decimals when in plain/absolute form (e.g. ₹3,45,000, $3M). EXCEPTION: any amount rendered in Indian compact crore/lakh form (Cr, L, "L Cr", "k/K Cr") displays to exactly 2 decimal places (e.g. ₹27.00 Cr, ₹5.50 L). RETURNS and ALLOCATIONS (return %, CAGR, IRR/XIRR, gain/loss %, YTM, allocation/weight %, % of portfolio, credit-quality %, expense ratio) display to exactly 2 decimal places. Do NOT round per-unit values (NAV, share price, EPS, book value, dividend per share) or durations (yrs) and ratios (Sharpe, P/E, beta) — leave their existing precision.
- **Returns by fund age**: For any fund, PMS, ETF, MF, SIF, or PE scheme younger than the period being shown (i.e. fund age < 1Y / 3Y / 5Y / 10Y as applicable), do NOT populate that return column — display "—" / "N/A" instead. Always include a "Since Inception" (SI) returns column alongside period columns so newer funds remain comparable. For composite scoring (e.g. PMS league table), renormalize remaining weights when a period return is unavailable due to fund age — never let a young fund's score be unfairly penalized by treating missing 3Y/5Y as a zero contribution. Tag young funds with an "<3yr" badge in league tables for transparency.

## PMS onboarding and initial contributions
- A new PMS investment must accept its initial contribution amount and actual contribution date at the first entry. Do not require a statement: the first statement may arrive a month later.
- Save the portfolio, opening contribution ledger entry and contributed-capital snapshot atomically. A failure must not leave a partially saved investment.
- A name-and-entity registration without financial history must remain visible as **Setup required**. Open that same record to add the initial contribution; do not ask the user to create a duplicate or repair the database.
- Before the first independent statement, clearly identify any displayed value as **recorded contributed capital**, not a statement valuation or earned return. Do not invent XIRR, gains, statement dates or document evidence.
- A PMS awaiting its first statement must not suppress Gains or combined XIRR for the other PMS investments. Exclude that mandate from performance totals and the gain-percentage cost denominator, name the exclusion visibly, and label the combined return as partial. Keep any recorded contribution in AUM. Other missing-history gaps must still block an unsupported combined XIRR.
- When a statement arrives, preserve the actual contribution dates and initial capital. Reconcile repeated contribution evidence without counting the same payment twice.
- Keep the investing entity, currency, sidebar filters and aggregation safeguards consistent. Missing values are unavailable, not zero; totals must disclose incomplete coverage.

## Destructive actions — app-wide rule
- Always place **Delete**, **Remove**, trash icons and equivalent destructive actions inside a **three-dot overflow menu**. Never display them as standalone buttons or icons.
- This applies to every section, including rows, cards, dialogs, document vaults, attachments and seller/acquisition records.
- Keep any existing confirmation and ownership/security checks. Moving an action into the menu must not bypass its safeguards.

## Working agreement for small changes
- Own the stopping point. Before editing, identify the exact requested outcome and the minimum check that will confirm it. When the change and check are complete, report the result and stop automatically; the user should not need to monitor progress or ask you to stop.
- Make the smallest change that answers the request. Do not expand it into related investigations, refactors, or new features without a concrete blocker or an explicit request.
- Do not delegate narrow fixes to subagents. Use them only when substantial, independent work genuinely benefits from parallel work.
- Check the affected behavior once with a focused test. Run a build/type check only when the change warrants it; unchanged record structure does not require a whole-project type check. Do not repeat passing checks or run the full suite for a small fix.
- If two genuinely different attempts fail, stop and report the exact blocker instead of continuing to iterate. State clearly what is done, what is unverified, and whether anything has been published.
- When asked to stop, stop immediately: do not run one more check, restart, or background task. Give a concise status instead.

## App-wide report discrepancy workflow
- Expect report formats, column layouts and investment headings to change. A format or heading change alone is not an error and must not block an operation.
- Interactive recognition is the primary workflow: when a name, category, identifier or layout differs from what the reader recognises, retain the uploaded source and usable extracted details, explain the uncertainty and ask the user which existing investor, investment or category the item belongs to. Allow the authorised user to correct or confirm the association and continue within the same workflow; do not demand a backend fix or a fresh upload merely because recognition was uncertain.
- Manual re-entry is a last resort when essential details genuinely cannot be recovered. It is not a substitute for interactive matching and correction of already readable data. An unfamiliar identifier is reviewable evidence, not automatically proof of a new investment or an invalid transaction.
- Distinguish a recognition alert from a data-integrity conflict. For duplicate transactions or overwrites that would corrupt existing data, show the exact affected records, before/after figures and consequences, and prevent the unsafe write. Offer a safe existing-record link or separately audited correction where supported; never provide a generic “accept” that permits corruption.
- Before adding or retaining a blocker, ask: "Is this a material difference that makes this operation unsafe?" Assess the actual financial, ownership, duplication and history impact, not merely whether a parser template matched. Do not invent a universal monetary threshold or silently waive essential safeguards.
- Use available identity clues together (such as ISIN/security code, folio/account, owner, currency, manager, dates and transaction continuity) to suggest that differently headed records represent the same investment. A name mismatch alone must not block or automatically merge records. Show the matching clues, conflicting evidence and proposed link for an authorised user's decision.
- Readable reports with numerical differences or uncertain non-essential classifications must use a user review, not an administrator-only backend waiver.
- Show the original figures, the proposed saved figures and the exact discrepancy. An authorised user must be able to correct the figures or explicitly confirm them.
- Give clear instructions for every reviewable alert: what changed, the potential financial effect, what the user should check, and what accepting or correcting it will do. If there is no material safety reason to block, let the user proceed after explicit acceptance rather than requiring backend intervention.
- Mark confirmed warnings as reviewed and remove them from unresolved warnings. Retain the original report, discrepancy, confirmed figures, user and timestamp in audit evidence; acknowledgement is not deletion or independent verification.
- For accepted investment-identity links, retain both original headings/identifiers, the matching clues, the approved destination, the user's decision and timestamp. Do not repeatedly present the same accepted uncertainty as unresolved unless new or conflicting evidence changes the basis of that acceptance.
- Manual transactions may precede supporting contract notes. Reconcile the note to existing transactions and attach its evidence without creating duplicate cash flows or replacing current positions, demerger/allotment history or cost allocations. Present uncertain matches in the import workflow for explicit acceptance; any change to the existing transaction's economics requires a separately reviewed correction.
- Bind confirmation to the exact file, owner, figures and relevant record state. Changed evidence requires a fresh review. Never silently replay a financial write or create balancing entries.
- Keep genuine hard stops: permissions/tenant isolation, invalid or unreadable essential data, duplicate financial transactions, stale/tampered reviews and unapproved changes to protected history. Provide an actionable explanation rather than a generic error.
- This is the standing policy for every asset class and report workflow. Do not claim all existing flows comply without checking and implementing them.

## Direct Stocks reconciliation and contract-note continuity
### Required procedure for each remaining reconciliation
1. Start a timer immediately. State the one item, intended change, expected files and minimum check in one sentence.
2. Identify the evidence once: use one combined lookup for the holding and transactions. If essential evidence is missing, report the exact blocker and stop; do not conduct a prolonged search.
3. Get one approval where needed. Present quantity, cost, sale proceeds and proposed closing balance together.
4. Apply the existing method to that item's approved record only. Do not introduce new calculation rules, refactor, investigate adjacent issues or change another position without separate approval.
5. Verify proportionately: run the focused check for that record. Do not run the full test suite or a whole-project type check for unchanged record structure. Restart once if needed to activate the change; do not take repeated login-page screenshots as evidence of financial-history correctness.
6. Stop at 60 seconds after approval. If unfinished, report exactly what was saved, what passed and what remains pending. Do not silently extend the time or claim completion. If the agreed check passes sooner, report and stop immediately.
7. Finish with a short status: result, verification, publication status and measured elapsed time. Then stop: no next-item investigation, follow-up proposals or publishing unless explicitly requested.

If the existing method cannot handle an item, report that immediately rather than turning a record correction into a coding exercise. When explicitly told to change the record and stop, make only the authorized change and stop; disclose any checks or activation left pending.

### Prepared reconciliation queue
- For “Next item”, use `docs/direct-stocks-reconciliation-queue.md` directly. Keep it updated after each decision; do not repeatedly search the report or rediscover the list.
- Review only the selected item's records. Skip broker-dependent items until evidence arrives, and never treat a cancelled question as approval.

### History protection
- The user-approved position reconciliations are the final working baseline. Do not reopen, recalculate from conflicting old imports, or replace their approved ownership, dates, quantities, costs, cash settlements or closing balances without explicit approval for that specific position.
- Keep their existing enforced ledger and import-overwrite protections in place. Retain original evidence and correction history; genuinely new transactions are incremental additions, not replacements of the accepted baseline.
- Live market prices and dated fund NAV updates are not frozen by history protection. Unresolved Nifty BeES histories are outside the approved baseline and remain parked until the requested broker evidence is supplied.
- Every subsequent approved reconciliation must have enforced history protection, not merely a matching calculation or label.
- Future share actions are to be recorded through contract notes. Apply each genuinely new transaction incrementally to the existing confirmed position and ledger.
- New contract notes must never replace, rebuild, redate, reprice, delete or reactivate previously confirmed or superseded history. Genuine new trades may change current units, cost and cash flows only by their own transaction effects; live valuations remain independent.
- Repeated notes or overlapping fills are evidence, not additional transactions. Confirmation must be idempotent so a repeat import cannot apply the same trade twice.
- Conflicting identity, quantities or historical evidence must stop the affected change for explicit review while leaving confirmed history intact. Changes to protected history require a separate, explicitly approved audited replacement.
- Do not claim all positions are protected until their protection has been implemented and verified; apply these requirements to each subsequently approved reconciliation.

## Multi-Tenant Architecture Rules (apply to all NEW work; do NOT refactor existing routes/old code unless explicitly asked)

1. Tenant-owned/private data must include `tenant_id`.
2. `tenant_id` must be set server-side only.
3. Never trust `tenantId`/`tenant_id` from the frontend.
4. Resolve the active tenant on the server (use `resolveActiveTenantId`).
5. Check the user's role before writes (use `checkTenantRole`).
6. Viewer role is read-only.
7. All tenant-owned reads must filter by active tenant.
8. PATCH/DELETE must verify record ownership before modifying (`assertRecordBelongsToTenant`).
9. Public/global market/reference data should remain readable by all logged-in users.
10. Global/reference writes require system-admin authority (use `checkSystemAdmin` or `requireSystemAdmin` from `server/adminGuard.ts`).
11. Do not break existing RLS policies.
12. Do not enable new RLS unless explicitly asked.
13. Do not over-restrict public/global reads in the name of tenant security.
14. If a feature mixes global data and tenant-owned annotations, keep the global data shared and store the tenant-specific layer in a separate table with `tenant_id`.
15. If unsure whether data is global or tenant-owned, stop and ask before implementing.

### Classification reference
- **Public/global (readable by all logged-in users; writes are system-admin only):** market data, companies, stock prices, public financials, NAVs, benchmarks, public ratios, earnings data, sector data, entity aliases, PMS scheme catalog, MF manager history.
- **Tenant-owned (isolated per tenant):** portfolios, holdings, notes, watchlists, decisions, assumptions, triggers, catalysts, goals, rebalance targets, private investments, PE/PMS holdings, debt funds, insurance, fixed income, manual portfolios, uploaded files, snapshots, dossiers, themes, tenant annotations, user-created reports.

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
## Attached assets hygiene
- Images (png/jpg/jpeg/gif/webp) in `attached_assets/` are git-ignored — chat screenshots previously bloated git history and broke publishing (413). Document uploads (xlsx/pdf/csv/docx/txt) remain tracked.
- Periodic cleanup: `find attached_assets -type f \( -iname '*.png' -o -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.gif' -o -iname '*.webp' \) -mtime +30 -delete` removes screenshots older than 30 days from disk if they pile up.




## Instructions for Agent: task scope and control

### Single Alternatives transaction-entry route

- For new transactions, use **Alternatives → Add / update → Enter transaction history**. Select the investment and transaction type, enter the payment details, and save once.
- For a fund payout, select **Distribution** within that same workflow. Keep required distribution components and withholding information together with the receipt.
- For a combined repayment and interest receipt, select **Principal + interest payment** in that same workflow. Complete the opening baseline once; enter principal, gross interest, withholding and actual net receipt together. Reuse the distribution ledger: components must not create additional cash flows or silently change a dated valuation.
- **Reconstruct history** is for reviewing or correcting existing history, not a competing route for recording routine new payments.
- Keep annual tax allocations, valuation uploads and audit corrections separate from new cash transactions. Preserve existing records; do not add alternative forms that can record the same receipt twice.

- Work only on the specific task I request in my latest message.
- Before editing, briefly state your understanding of the task, the files or areas you expect to change, and how you will verify the result.
- If the task could require changes beyond that scope, explain why and wait for my approval before making them.
- Do not start follow-up features, broad refactoring, redesigns, database changes, dependency upgrades, or deployment unless I explicitly request them.
- Do not create or start background tasks from suggestions without my approval.
- Make the smallest change that completes the requested task. Test that change, report the result, and stop.
- Choose only the minimum verification relevant to the change. Do not automatically run a check script plus additional actions as a fixed routine.
- Locate relevant code with targeted searches and read only necessary sections. Avoid repeated investigation or rerunning passing checks unless new evidence or a change makes them necessary.
- If you discover an unrelated issue, report it as a suggestion. Do not fix it in the same task.
- If progress is blocked or a test repeatedly fails, stop and tell me what happened and what decision is needed. Do not continue indefinitely trying unrelated approaches.
- At the end, list the files changed, tests performed, and any remaining issue.
---
name: Period performance report
description: Availability and cash-flow rules for the two-date money-weighted IRR report
---
- Ledger rows with `reversalOfTransactionId` set are undo rows: inverse action, negated amount, SAME-sign (positive) charges. Any consumer turning ledger rows into cash flows must use the **negation of the forward formula** applied to the row's own fields — applying the forward formula to the row's action double-counts instead of cancelling.
- **Why:** an undone BUY is stored as a SELL with negative amount; treating it as a normal SELL yields another negative flow, so original + undo reinforce and corrupt IRR/gain.
- Boundary absence is only zero with evidence: an identity with trades between a statement date and the boundary but **absent from that statement** is unknown at that boundary (opened in the gap → its buy flow is outside the period, so a zero start fakes a gain). The traded-after check must cover absent identities, not just ones present in the snapshot.
- Equity/MF/foreign XIRR flows anchor at the requested period boundaries (a ≤7-day-stale historical price IS the boundary value — last trading day); PMS historical reports use the latest statement on or before each boundary, allow a full quarterly gap, and disclose actual statement dates. Exact net-worth bridges and Intelligence windows remain strict.
- LRS/DBS quarterly statements from 2023 onward are durable historical checkpoints, not replaceable current-state imports. Three-year views may use the latest statement on or before each boundary within the 100-day quarterly allowance and must disclose the actual dates.
- PMS cash flows inside the requested period but after the last accepted statement make the row explicitly unavailable — the measured window would silently ignore real money movements.
- Report fetch is explicit (Compute IRR button) since it may hit historical price APIs — allowed for on-demand reports, matching the gains-statement precedent. The coverage endpoint (statement dates only, no price calls) is the page-load-safe companion.
- A PMS fund's first statement date is data-coverage evidence, NOT inception evidence: with no start-boundary statement, "began in period" (startValue 0) requires the earliest recorded cash flow to be in-period AND an INVESTMENT; anything else is unavailable. **Why:** production booked an entire fund value (₹55 Cr) as "gain" because empty pms_cash_flows + mid-period first statement was read as inception.
- PMS name+entityId grouping must apply inside the report builder itself (union statements and flows across re-import rows, newest import wins per statement date), not just in coverage/summary views — split boundaries otherwise make each row look partial.
- Boundary holding with no resolvable market price may fall back to its own statement's stated value when the statement is inside the staleness window — statement freshness equals price freshness; a statement outside the window never qualifies.
- Drill-down rows are split per entity **and** account (holding-level entity tags override the portfolio's); aggregates for any filtered subset must be recomputed with the shared aggregation (shared/period-report + shared/xirr) over exactly the displayed rows — server class totals and client drill totals must use the same math or they diverge.
- Trade ledger rows often lack the entity tag their statement holdings carry: attach a trade's cash flow to the unique same-account identity state before ever opening a new row keyed by the trade's own (possibly missing) entity, or flows split off into spurious phantom rows.
- Entity re-tag guard: same identity+account valued under one entity at the start boundary and another at the end, with no trades explaining either side, means the value moved between tags, not owners — both rows must go unavailable; letting the re-tagged side start from zero fabricates its entire value as gain.
- Boundary collection must key by entity+identity, never identity alone: the same ISIN held by two entities in one joint account is two positions — identity-keyed maps sum both owners' values under whichever entity tag came first (completion review caught exactly this).
- An untagged trade on an identity that multiple entities hold in the same account cannot be attributed without guessing (one owner would show a value jump with no flow, the other a flow with no value change) — force every variant unavailable instead of picking one.
- ISIN→Yahoo pricing: search is not identifier-authoritative (hits don't echo the ISIN), so Indian (IN-prefixed) ISINs accept only .NS/.BO hits; chart meta currency must match exactly and mixed-case minor units (GBp, ZAc) are rejected outright — a case-insensitive compare turns pence into pounds (100x). Cache successful lookups only; never cache fetch errors as "no price".

Currency-separated rows alone do not make period returns safe. A monetary event linked to the same account, owner and security but denominated differently from the boundary position must invalidate both affected states unless dated currency normalization is actually performed.

**Why:** Separating a native USD purchase from INR boundary values can leave the INR row showing the purchase-funded increase as profit, even while the separate USD row is unavailable.

**How to apply:** Cover every consumed monetary action, not only BUY/SELL; use exact scoped identity, preserve cancellation of reversals, and make the affected aggregate incomplete rather than silently omitting the contribution.

Net-worth bridges compare actual closing positions on both selected dates; their flows run after From through To. Inclusive period-performance reports retain the prior-day opening convention.

**Why:** Applying the inclusive-period convention to a two-date wealth comparison silently shifts the requested opening position by one day.

**How to apply:** Adapt dates at the bridge boundary consistently for every asset class. Dated stock quantities come from accepted transaction versions, not today's shares or saved-purchase summaries; price gaps and corporate-action valuation gaps must remain explicit.

For Direct Stocks dated views and their bridge contribution, use the latest available close on or before the requested date, even beyond seven days; disclose older carried-forward values as estimates.

**Why:** The user explicitly prefers an automatic nearest-earlier valuation over managing routine stale-price exceptions. A later price would introduce information unavailable at the requested date.

**How to apply:** Expand the historical lookup automatically when the recent window is empty, retain actual quote dates, include estimates in scoped totals, and anchor estimated period returns to the requested dates. Keep this opt-in policy separate from stricter consumers and retain currency, identity, quantity and corporate-action safeguards.

Direct Equity period XIRR is a separate user-selected start/end window, not a replacement for lifetime or current-cycle returns. It uses the start-day closing position and movements after that close through the end-day close.

**Why:** The user requested the mutual-fund-style date selection specifically for Direct Equity. Reusing lifetime returns under a period heading or dropping positions exited during the window would misstate the requested performance.

**How to apply:** Include retained fully exited positions and their actual receipts; allow earlier requested dates when evidence supports them. Preserve unavailable coverage and currency separation, and do not invent a purchase or mutate history to calculate a window.

A reviewed full exit can establish zero from its retained opening position and exact reconciled sale ledger without an inception purchase date. It cannot establish a position before its earliest dated opening evidence.

**Why:** Requiring an original purchase transaction disconnects already-approved sale-only exits, but backtracking them indefinitely invents ownership before the saved statement.

**How to apply:** Retain the opening statement date as position evidence, not a cash flow, and keep earlier requested windows unavailable.

An intact approved demerger pair can contribute to a combined period XIRR across allotment using genuine boundary values and cash flows. Individual company period returns remain unavailable without supported transfer valuation.

**Why:** The combined investment continues through a non-cash action; separate source/new-company returns otherwise turn transferred value into artificial loss or profit.

**How to apply:** Require both owner/book/currency-scoped sides in the displayed aggregate, include real fractional cash once, preserve stale-price and split guards, and never substitute carried acquisition cost for a transfer valuation.

PMS generic historical reports retain the historical reporting engine's statement-date convention rather than pretending PMS has daily market values. The interactive period selector has separately approved nearest-statement windows.

**Why:** The user requested PMS start/end controls like Direct Equity, but PMS statements may be quarterly. Actual measurable dates can differ from the requested dates; silently presenting an exact daily return would mislead.

**How to apply:** Generic reports preserve the quarterly coverage limit and post-closing-flow blockers. The interactive period selector follows [nearest statement windows](nearest-statement-windows.md): show both actual statement dates and gaps, include flows only in the actual observed interval, and suppress combined rates for differing actual windows. Keep since-inception returns separate and calculate on demand without triggering other asset classes' market-data requests.

**Rule:** Show the portfolio's recorded value separately from the subset that supports an investment XIRR. Statement-date inventories alone must not declare native asset history unavailable.

**Why:** The legacy cross-asset page excluded funds based on old snapshot dates even when the fund section could reconstruct dated units and NAVs. Its partial return subtotal was presented as “All Asset Classes,” which made the portfolio appear understated.

**How to apply:** Reuse each asset section's effective history, preserving currency, corrections, continuity, owner scope and evidence limits. A current dashboard valuation or an IIFL monthly account total establishes value, not complete cash flows; never insert it into a covered-return calculation simply to match wealth. Label annualisation and the covered subset explicitly; keep detailed source notes collapsed.

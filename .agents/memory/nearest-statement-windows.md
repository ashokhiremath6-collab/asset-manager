---
name: Nearest statement date windows
description: Approved calendar-date selection for statement-based history and period XIRR, with actual-window disclosure.
---

**Rule:** Investment sections backed by dated statements may accept arbitrary requested dates and select the nearest saved observation for each investment and boundary. Equal-distance ties choose the earlier observation. Exclude future evidence. LRS Movement has its own month-end rule below; it is not a period XIRR.

**Why:** The user approved extending LRS's unrestricted calendar selection to other statement-based sections, including period XIRR, instead of requiring exact saved statement dates.

**How to apply:** Show selected and actual dates with day gaps. Statements can precede or follow requested dates; disclose this, including long gaps. Anchor values, FX, XIRR and cash-flow inclusion to the actual observation window, not the selected window. Reject a two-date return when both boundaries resolve to the same observation. Never substitute current register values or cumulative fields in strict history, relax identity/reversal/quantity safeguards, or mutate records. The separately approved Dashboard unchanged-register scenario is documented in portfolio-working-assumptions.md.

For IIFL position and movement views, use the saved monthly account reports once per owner rather than requiring duplicate per-holding manual valuations. If both boundaries select the same report, show the unchanged account value and zero value movement; do not infer a period XIRR.

The approved estimated Dashboard Bridge also permits both PMS boundaries to select the same monthly statement. Retain both dated marks; a shared report does not invalidate a balance-sheet comparison. Period XIRR still requires distinct actual observation dates.

**Why:** Applying the period-XIRR same-statement rejection to the Bridge removed PMS opening wealth while the Dashboard supplied its closing wealth, making a coverage gap look like a large increase.

**How to apply:** Allow shared marks only under the explicit estimated bridge policy, preserve currency/identity guards and original statement dates, and keep closing Dashboard parity and closing-minus-opening arithmetic.

**Why:** The user reaffirmed that uploaded month-end reports are the agreed boundary basis. A valid account-position comparison must not be blocked by return-history requirements or double-counted alongside its constituent holdings.

**How to apply:** Disclose actual report dates, preserve tenant/owner scope and printed-total conflict checks, and keep account value movement separate from cash-flow-complete returns. Never turn missing flows into assumed zero contributions or withdrawals.

**Rule:** Estimated combined statement-based period XIRR may pool actual dated values and flows across differing statement windows in every asset class. Missing investments may produce a clearly labelled partial estimate.

**Why:** The user rejected date-window blockers first for PMS and then explicitly required the same approximation approach across all asset classes so aggregation is usable.

**How to apply:** Keep source-date and long-gap disclosures, currency separation, and actual dated flows. Do not average percentages or pretend excluded investments are included. Direct Stocks and Mutual Funds retain their market-price/NAV adapters. Strict reports may explicitly opt out of approximation.

**Rule:** Dashboard black-box estimates can carry available dated marks to the requested boundaries without interpolation. Partial estimates must use the same investment subset at both ends.

**Why:** The user said a decent approximation is better than blocking for an exact number, and asked that the policy apply to the aggregate across all asset classes.

**How to apply:** Keep dated FX, ownership and correction safeguards. Never pair an opening-only holding with an unrelated closing-only holding. Never combine a full reviewed opening with a partial closing. Disclose that full selected-scope assumed expenses remain in a partial scenario. No usable pair or no solvable XIRR still means unavailable.

For the April-to-date overall portfolio calculation, the user authorised treating early-next-month statements (for example 1 or 6 April) as the preceding month's closing position when that is their reporting basis.

**Why:** The user explained that small differences in statement dates ordinarily reflect monthly reporting, rather than different economic valuation boundaries, and explicitly authorised this normalisation.

**How to apply:** Disclose source and assumed reporting dates, preserve saved records, and keep actual cash-flow dates unchanged. Treat the 31 March close as the opening for the 1 April period. Older carried marks are now permitted in the explicitly estimated Dashboard scenario, with long-gap warnings; absent values and external-flow completeness are not established by this assumption.

Period-return date selection should have an explicit Calculate XIRR action and a visible combined return, not only individual holding percentages.

**Why:** The user specifically requested the missing button and combined figure in Equity Mutual Funds after selecting two dates.

**How to apply:** Date edits invalidate the displayed result until calculation is requested. Aggregate scoped dated cash flows, including exited investments; separate currencies and disclose partial coverage. Do not use only current holdings or a weighted average of percentages.

**LRS Movement rule:** For each boundary, use the latest completed month-end statement set for the owner, including a statement dated on the boundary if it is month-end. Between reports carry statement marks where a verified dated quote or NAV is unavailable. Before maturity use documented native ELN face value, not its market mark or an inferred payoff.

**Why:** The user requested 30 September to 20 November without forward-looking evidence or variable market marks on ELNs. They wanted changes driven by dated repricing, not by moving FX or a comparison falsely reported as XIRR.

**How to apply:** Use common opening FX, disclose valuation and statement dates, and do not resurrect an obsolete section from the owner's prior reports. Require recorded principal or a DBS nominal corroborated by native par cost; do not treat arbitrary quantities or cost as face. Keep maturity and return diagnostics separate from the valuation policy.

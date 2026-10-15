---
name: Nearest statement date windows
description: Approved calendar-date selection for statement-based history and period XIRR, with actual-window disclosure.
---

**Rule:** Investment sections backed by dated statements may accept arbitrary requested dates and select the nearest saved observation for each investment and boundary. Equal-distance ties choose the earlier observation. Exclude future evidence.

**Why:** The user approved extending LRS's unrestricted calendar selection to other statement-based sections, including period XIRR, instead of requiring exact saved statement dates.

**How to apply:** Show selected and actual dates with day gaps. Statements can precede or follow requested dates; disclose this, including long gaps. Anchor values, FX, XIRR and cash-flow inclusion to the actual observation window, not the selected window. Reject a two-date return when both boundaries resolve to the same observation. Never substitute current register values or cumulative fields, relax identity/reversal/quantity safeguards, or mutate records.

**Rule:** Strict combined statement-based period XIRR requires complete evidence and a common actual start/end observation window, except for the user-approved PMS approximation below.

**Why:** A single combined period label would otherwise hide different measurable intervals across funds.

**How to apply:** Individual supported returns can remain visible with their own actual dates. Suppress the combined rate for differing actual windows or incomplete scope; retain currency separation. Generic historical reports and dashboard bridges keep their existing policies unless explicitly opted into nearest-statement windows. Direct Stocks and Mutual Funds retain their dated market-price/NAV approach.

**Rule:** PMS combined period returns may pool actual dated boundary values and flows across differing statement windows. Disclose this as estimated; incomplete coverage may show an explicitly partial estimate.

**Why:** The user explicitly rejected blocking combined PMS calculations merely because statement windows differ, saying a decent approximation is preferable to no number.

**How to apply:** Keep currency and ownership separation, actual statement dates, and individual evidence safeguards. Never average fund percentages, invent missing values, or imply an excluded fund is included. Show long date gaps and excluded funds. This overrides the common-window restriction for PMS, not other historical reports.

For the April-to-date overall portfolio calculation, the user authorised treating early-next-month statements (for example 1 or 6 April) as the preceding month's closing position when that is their reporting basis.

**Why:** The user explained that small differences in statement dates ordinarily reflect monthly reporting, rather than different economic valuation boundaries, and explicitly authorised this normalisation.

**How to apply:** Disclose source and assumed reporting dates, preserve saved records, and keep actual cash-flow dates unchanged. Treat the 31 March close as the opening for the 1 April period. This assumption does not establish absent valuations, permit stale balances to be carried indefinitely, or certify external-flow coverage.

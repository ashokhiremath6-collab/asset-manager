---
name: Nearest statement date windows
description: Approved calendar-date selection for statement-based history and period XIRR, with actual-window disclosure.
---

**Rule:** Investment sections backed by dated statements may accept arbitrary requested dates and select the nearest saved observation for each investment and boundary. Equal-distance ties choose the earlier observation. Exclude future evidence.

**Why:** The user approved extending LRS's unrestricted calendar selection to other statement-based sections, including period XIRR, instead of requiring exact saved statement dates.

**How to apply:** Show selected and actual dates with day gaps. Statements can precede or follow requested dates; disclose this, including long gaps. Anchor values, FX, XIRR and cash-flow inclusion to the actual observation window, not the selected window. Reject a two-date return when both boundaries resolve to the same observation. Never substitute current register values or cumulative fields, relax identity/reversal/quantity safeguards, or mutate records.

**Rule:** A combined statement-based period XIRR requires complete evidence and a common actual start/end observation window across displayed investments.

**Why:** A single combined period label would otherwise hide different measurable intervals across funds.

**How to apply:** Individual supported returns can remain visible with their own actual dates. Suppress the combined rate for differing actual windows or incomplete scope; retain currency separation. Generic historical reports and dashboard bridges keep their existing policies unless explicitly opted into nearest-statement windows. Direct Stocks and Mutual Funds retain their dated market-price/NAV approach.

---
name: Single-date fund purchases
description: User-confirmed interpretation of one dated opening mutual-fund position followed by recorded redemptions.
---

Treat a saved single purchase date with the original full cost and units as one opening purchase lot when later linked redemptions reconcile to the remaining units. Do not mistake the tiny remaining cost basis after redemptions for the original purchase amount, and do not create a duplicate BUY transaction just to calculate XIRR.

**Why:** The user explicitly clarified that a single saved purchase date represents one purchase lot; treating the lack of a separate ledger BUY row as proof that the purchase cannot be used made the displayed XIRR unnecessarily unavailable.

**How to apply:** Use the original saved opening cost/date, the actual redemption cash flows, and the dated residual valuation. Require identity, date, currency, and unit reconciliation; distinguish source-held opening evidence from separately entered ledger rows in the explanation.
---
name: LRS coupon exits
description: Treat a linked full bond sale as current-position evidence without inferring partial bond values from mismatched notional units.
---

**Rule:** For a coupon instrument, a complete linked buy/sell unit reconciliation can close the current holding even if an old INR statement mark survives. Never scale a partially sold bond's value from its unit count; different statements can express note counts and face/notional units differently. A blank native-currency value alongside an INR statement mark is not, by itself, evidence of a zero holding. Likewise, a similar DBS name in another account is a review clue, not automatic proof of identity.

**Why:** A recorded full sale was overlooked because bond quantity projection was entirely disabled to avoid erroneous multiplication. This left a historical INR mark in current wealth totals despite a complete linked exit. Initially treating the blank native column or a name-similar DBS row as decisive would have led to an unsafe correction.

**How to apply:** When a coupon position appears overstated, inspect current linked trade and record-history revisions and reconcile buys and sells in native units before changing a valuation. Close only on a complete, valid exit; retain history for XIRR and audit. Flag ambiguous INR-only values or cross-account duplicates for review rather than deleting them by inference.
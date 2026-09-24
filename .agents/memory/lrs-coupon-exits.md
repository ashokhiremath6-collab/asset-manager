---
name: LRS coupon exits
description: Treat a linked full bond sale as current-position evidence without inferring partial bond values from mismatched notional units.
---

**Rule:** For a coupon instrument, a complete linked buy/sell unit reconciliation can close the current holding even if an old INR statement mark survives. Never scale a partially sold bond's value from its unit count; different statements can express note counts and face/notional units differently. A blank native-currency value alongside an INR statement mark is not, by itself, evidence of a zero holding. Likewise, a similar DBS name in another account is a review clue, not automatic proof of identity.

**Why:** A recorded full sale was overlooked because bond quantity projection was entirely disabled to avoid erroneous multiplication. This left a historical INR mark in current wealth totals despite a complete linked exit. Initially treating the blank native column or a name-similar DBS row as decisive would have led to an unsafe correction.

**How to apply:** When a coupon position appears overstated, inspect current linked trade and record-history revisions and reconcile buys and sells in native units before changing a valuation. Close only on a complete, valid exit; retain history for XIRR and audit. Flag ambiguous INR-only values or cross-account duplicates for review rather than deleting them by inference.

**Rule:** When a corrected coupon-security trade loses its imported statement-file identifier, follow only its exact correction ancestry to keep the original linked settlement cash. Do not match another statement's similarly named or similarly keyed cash leg, or use quantity × corrected display price as the investor outflow while that settlement is available.

**Why:** A two-step price correction left the security linked to its imported event but stripped its source-file identifier; the current-version selector then retired the genuine cash companion, producing a spurious near −100% short-period XIRR.

**How to apply:** For implausible coupon returns, inspect the active trade, correction ancestry, retired source trade, and linked cash leg. Verify trade/settlement dates and actual native signed cash before accepting quantity × price; preserve source evidence and do not rewrite production trades to fix projection errors.
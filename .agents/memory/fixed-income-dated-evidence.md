---
name: Fixed-income dated evidence
description: Why fixed-income historical reports require dated marks rather than bond or deposit pricing assumptions.
---

Fixed-income history must not inherit equity or fund unit-pricing conventions. Require recorded boundary valuations and disclose that returns use recorded cash flows, not a verified complete coupon schedule. Bond quantity may be face/notional value, so quantity × displayed price must not replace a linked statement settlement amount.

**Why:** The register mixes bonds and deposits, and a purchase-price field can represent either total cost, percentage of par or unit price. Coupon rates, face values and maturity dates cannot establish historical market value, receipt completeness or maturity proceeds. A face-value quantity multiplied as equity units can inflate cash flows by an order of magnitude and drive XIRR toward −100%. Treating an edit timestamp as a price date would manufacture evidence.

**How to apply:** Preserve exact dated marks, corrections and reversals. For coupon instruments with linked statement security and cash legs, use the settlement leg as cash evidence while retaining corrected security quantity for position reconciliation; do not derive displayed purchase value from notional quantity. Keep missing boundaries unavailable, including periods before the first recorded valuation. An explicit zero valuation is evidence; passing maturity is not. Today’s dated mark must reconcile with the displayed register. Retained historical observations may support past reports for removed entries, but removal alone cannot establish a current zero. Reconcile overlapping trade and manual cash-flow evidence before counting either.
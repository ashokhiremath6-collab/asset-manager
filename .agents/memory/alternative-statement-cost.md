---
name: Alternatives statement cost
description: Alternatives purchase-cost review must not inherit PMS initial-capital semantics.
---

Alternatives valuation imports may populate invested/purchase cost from an explicit holdings total cost. Do not apply this interpretation to PMS mandate initial capital.

**Why:** Reusing PMS extraction semantics left the Alternatives cost field empty despite a clearly reported purchase cost. A zero placeholder then looked like an extracted zero. The user confirmed that the Alternatives field should use that reported cost.

**How to apply:** Keep PMS capital evidence unchanged, retain reconciliation and missing-history warnings, and never manufacture dated payments from aggregate income. Keep statement annualized yield separate from XIRR. Show digit-grouped review amounts to make crore-scale figures easy to verify; never apply an arbitrary multiplier to repair a misreading.

A mathematically reproducible Alternatives XIRR does not verify payout dates or complete payout coverage. Keep it visible with an explicit recorded-history limitation rather than claiming independently verified history. Do not show a like-for-like variance against an annualized yield of a different methodology.

**Why:** The user requested verification after a correct valuation produced a different calculated return from the manager's annualized yield. An existing payout can explain the calculation without the supplied statement verifying its payment date.

**How to apply:** Check the active ledger read-only and disclose its actual opening basis and payout timing. Accept user-entered payment dates as calculation inputs; do not demand a separate statement date or mark them deficient merely because the statement shows only aggregate income. Never change or duplicate transactions from that aggregate.

**Why:** The user explicitly confirmed that entered payout dates may be presumed for XIRR when the statement supports the income amount. Describe the calculation basis neutrally, without claiming an independent audit or inventing missing dates.
---
name: Alternatives statement cost
description: Alternatives purchase-cost review must not inherit PMS initial-capital semantics.
---

Alternatives valuation imports may populate invested/purchase cost from an explicit holdings total cost. Do not apply this interpretation to PMS mandate initial capital.

**Why:** Reusing PMS extraction semantics left the Alternatives cost field empty despite a clearly reported purchase cost. A zero placeholder then looked like an extracted zero. The user confirmed that the Alternatives field should use that reported cost.

**How to apply:** Keep PMS capital evidence unchanged, retain reconciliation and missing-history warnings, and never manufacture dated payments from aggregate income. Keep statement annualized yield separate from XIRR. Show digit-grouped review amounts to make crore-scale figures easy to verify; never apply an arbitrary multiplier to repair a misreading.
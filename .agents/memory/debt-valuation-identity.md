---
name: Debt valuation identity
description: Statement ISINs take precedence over research scheme codes when pricing debt holdings.
---

Resolve the statement ISIN before using an imported or research-linked scheme code for debt-fund pricing. Use the same resolved identity for current NAVs and historical boundaries.

**Why:** Production debt holdings had research codes for different Direct/Regular plans even though their statement ISINs correctly identified the held plans. Comparing historical values from those codes with saved register values produced artificial bridge differences.

**How to apply:** Keep the saved codes, source dates, units and transaction evidence unchanged. Apply verified pricing at read time across the debt register, Dashboard, Family Summary and Bridge, retaining the actual NAV date. If an exact ISIN cannot yet be resolved, do not fall back to a conflicting research code.

---
name: Current-value aggregation parity
description: Canonical current-value rules shared by Dashboard, Family Summary, and future wealth totals.
---

Every current-value surface must apply the same ordered policy: tenant corrections before selection, canonical duplicate/current-snapshot selection, current-view supersession, native-currency valuation, exactly one INR conversion, then holding-owner allocation with only the unexplained residual assigned to the primary fallback. Shared portfolio types may merge each included owner's newest eligible statement slice; PMS is full-replacement and must use only its newest eligible statement, with owner filtering confined to that statement. Owner-filterable detail lists must expose current slices separately while preserving the all-owner total and assigning a complete snapshot's headline residual to its portfolio-owner fallback. Materialize each source portfolio's owner fallback before merging same-name portfolios. Status inclusion and asset-class identity, including Alternatives subcategories, must also remain shared.

**Why:** Independent endpoint logic previously allowed one surface to keep stale or superseded rows, ignore corrections, double-convert currency, collapse categories, or place a correct grand total under the wrong family member.

**How to apply:** Route new asset classes and valuation changes through the canonical aggregation policy rather than adding route-local totals. Keep live quote/NAV eligibility separate from ownership allocation: any snapshot-backed holding may carry an owner even when it is not live-priced. Page headline totals must sum the same corrected, filtered holding rows as their category table; never mix a snapshot-header summary with row-level category arithmetic.
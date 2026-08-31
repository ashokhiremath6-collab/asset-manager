---
name: Dashboard tally integrity
description: Accounting rules for reconciling source statements, holding rows, market overlays, and dashboard totals.
---

Every current dashboard number must be projected from one canonical set of scoped valuation contributions. A full-scope statement header is the source total; a filtered or owner-merged view uses only its selected source rows because the full header is not comparable. Live price and NAV movement is a separate disclosed adjustment. Header-versus-row variance remains visible and must never be hidden by a market overlay. Reconciliation must use that same live dashboard projection for its current/closing authority; statement values are evidence and fallback, not a replacement for eligible live values.

**Why:** Independent aggregation paths can compensate for each other and make the grand total look correct while an individual class or account is wrong. Production statements can also contain small rounded header-versus-row differences, so changing imported evidence to force equality would be misleading.

**How to apply:** Derive class, portfolio, entity, and grand totals from the same contribution list. Require source total + disclosed adjustment = dashboard value, compare applicable statement headers to effective holding rows, and label any failed invariant as needing review. Never net a native-currency movement into an INR baseline without dated FX evidence; keep it separate and explicit.

For the authorized prospective cutover, partial boundary evidence must not blank the whole opening. Preserve covered dated opening evidence, carry only a separately evidenced uncovered live balance unchanged, keep recorded purchases/sales explicit, and make valuation gain/loss the conserving residual. If an opening must fall back to the dashboard source basis, label the result projected with review exceptions rather than complete.
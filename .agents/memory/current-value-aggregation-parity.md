---
name: Current-value aggregation parity
description: Canonical current-value rules shared by Dashboard, Family Summary, and future wealth totals.
---

Dashboard owns aggregation, not asset valuation. Asset processes own records, effective holdings, valuation dates, pricing, currency conversion and the cash-flow inputs. Dashboard may calculate combined portfolio XIRR from those inputs, never average class XIRRs. Grouping, allocation presentation and valuation receipts must not reinterpret underlying asset values.

**Why:** The user explicitly requested this boundary after independently calculated headlines and asset-page values diverged. Maintaining a second running headline alongside class contributions creates another route for discrepancies.

**How to apply:** Consume already-valued, owner-scoped INR contributions, sum them once for the headline, and carry the source dates, completeness and warnings through unchanged. Keep valuation and record-selection operations outside the Dashboard summary process. Preserve existing financial policies during structural changes; moving a responsibility does not authorise changing saved economics.

Verified corrections of the priced security are changes of evidence identity, not backward movements in the same price series. Preserve that distinction in accepted Dashboard readings; continue rejecting genuine date regressions within the corrected series.

**Why:** A broker abbreviation can carry a parent's valid ticker even when the holding's verified ISIN identifies a separately listed company. Switching to that company's older available close is a legitimate identity repair, not a reason to reject the Dashboard forever.

**How to apply:** Require curated/approved identifier evidence, retain the original financial transactions, audit the source change, and test the real Dashboard and holdings endpoints together. Separate lots of one verified issuer must remain separate without blocking pricing merely because their headings differ.

Every current-value surface must apply the same ordered policy: tenant corrections before selection, canonical duplicate/current-snapshot selection, current-view supersession, tombstone removal, native-currency valuation, exactly one INR conversion, then holding-owner allocation with only the unexplained residual assigned to the primary fallback. Supersession must see authoritative rows even when they are tombstoned; remove them only after they have suppressed matching legacy rows. Shared portfolio types may merge each included owner's newest eligible statement slice; PMS is full-replacement and must use only its newest eligible statement, with owner filtering confined to that statement. Owner-filterable detail lists must expose current slices separately while preserving the all-owner total and assigning a complete snapshot's headline residual to its portfolio-owner fallback. Materialize each source portfolio's owner fallback before merging same-name portfolios. Status inclusion and asset-class identity, including Alternatives subcategories, must also remain shared.

**Why:** Independent endpoint logic previously allowed one surface to keep stale or superseded rows, ignore corrections, double-convert currency, collapse categories, or place a correct grand total under the wrong family member. Removing a reconciled DBS row before supersession also resurrected the legacy row it was meant to replace.

**How to apply:** Route new asset classes and valuation changes through the canonical aggregation policy rather than adding route-local totals. Keep live quote/NAV eligibility separate from ownership allocation: any snapshot-backed holding may carry an owner even when it is not live-priced. Page headline totals must sum the same corrected, filtered holding rows as their category table; never mix a snapshot-header summary with row-level category arithmetic.

For LRS, Dashboard must consume the register's authoritative row calculation, not reproduce its rules independently. A fix limited to removing deleted rows is insufficient when the register also projects corrected ledger quantities. History corrections must invalidate both headline and Dashboard caches together.

**Why:** Matching tombstone and residual rules still left the two surfaces disagreeing because only the register applied the effective ledger projection. Independent recalculation repeatedly required publishing without proving parity.

**How to apply:** Verify exact non-zero equality through the real headline and Dashboard endpoints, including corrections and deletions. Currency slices are not additional portfolios. Diagnostic evidence must be visible in the app and enumerate all blockers, not merely log the first failure.

For a complete statement with a corrected holding value, the effective headline is the original statement headline plus the explicit current-value correction delta. Keep the original difference between the statement headline and listed holdings; do not replace the headline with the row sum or let the old headline cancel a correction. For a partial/owner-merged selection, sum only retained corrected holdings instead. Any older summary endpoint must consume the same authoritative current rows as the main register rather than re-evaluating source snapshots independently.

**Why:** Independent summaries could preserve the uncorrected headline even when the holding was corrected, and a legacy foreign summary could resurrect a bond after the authoritative register had closed it from linked sales.

**How to apply:** Test complete and partial selections with corrections, including multi-owner residual allocation; compare every legacy/compatibility summary against the authoritative current-row result after a verified full exit.

Bulk reads must preserve approved current-position projections, not merely tenant correction overlays. A known exited holding with no saved current value must not become a missing-price/FX blocker in an aggregate.

**Why:** The stock reader and quote scheduler honoured an approved InvIT exit while the aggregate's direct table read resurrected an old purchase. Separately, raw bulk reads omitted approved demerger continuity that the stock reader restored. Matching quote dates cannot compensate for different position sets.

**How to apply:** Reuse authoritative continuity and current-holding projections before selection, retaining correction-overlay precedence. Keep recovery evidence inside its owning book. Integration fixtures must place recovered positions only in prior snapshots, not pre-populate the latest snapshot with the correct answer. Test cloned source lineages and other owners separately. Confirm already-reviewed closed trade evidence without replaying its purchases or sales; bind that eligibility to the signed review.

Parity proof must compare every populated class by owner as well as consolidated totals. Include remaining values after partial exits, excluded historical records, negative balances, and a class whose owners' balances offset to zero. Legacy ownership interpretation must be identical on section and aggregate reads without relying on visiting the section to repair saved records first.

**Why:** Equal grand totals can conceal class or owner mistakes. Positive-only inclusion drops overdrafts; dropping a net-zero class also erases its nonzero owner allocations. A section-only ownership repair makes results depend on navigation order.

**How to apply:** Compare actual section endpoints, Dashboard contributions and Family Summary branches using non-vacuous fixtures. Keep current-position status rules shared with page summaries, preserve signed contributions even when their class nets to zero, and project uniquely matched legacy ownership read-only before correction overlays.
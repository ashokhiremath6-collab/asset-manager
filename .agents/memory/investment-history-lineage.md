---
name: Investment history lineage
description: Cross-snapshot identity and correction-chain rules shared by stocks and mutual funds.
---

Keep durable investment lineage separate from statement-row identity. A copied snapshot retains lineage, while the original transaction continues to reference its immutable source evidence. Resolve legacy links using the historical holding's saved identity corrections before filtering history for the current holding.

For historical continuity audits, a saved-purchase fallback is not independent evidence that transaction history reconciles. Distinguish genuine ledger matches from quantities reproduced from the current holding itself, and inspect retained unlinked history before requesting more uploads.

**Why:** A fallback can appear perfectly reconciled while the actual purchase already exists under an older holding identity. Treating that as missing paperwork burdens the user; treating it as complete history hides the broken association.

**How to apply:** Audit corrected current positions, effective transaction versions, and exited-position evidence together. Report missing associations separately from genuinely absent transactions, and never assume an unmatched position has a verified zero balance.

**Why:** An identifier-less transaction can have authoritative security identity on its corrected source holding. Requiring the transaction itself to carry an ISIN disconnected valid history after re-import and made individual and portfolio XIRR disagree.

**How to apply:** Use the same resolution policy for holdings, history screens and return calculations. Require unambiguous identity within workspace, portfolio, owner, currency and folio. Never use a similar scheme name as proof. Preserve fresh-entry/removal boundaries and do not rewrite financial evidence to repair a display association.

Cross-portfolio fund history is an exceptional, explicitly reviewed association, not an extension of ordinary same-portfolio lineage. Count its older manual holding as historical evidence rather than a second current asset only while the reviewed identities and combined units still reconcile; follow unique successor snapshots in each original portfolio without changing the original ledger.

**Why:** A later CAS re-import replaces the target holding ID while prior manual transactions still cite their original book. Rewriting those transactions loses source evidence; leaving the manual current value active inflates net worth.

**How to apply:** Require exact owner, ISIN and folio and a non-overlapping cash-flow ledger before accepting a link. Apply the same accepted-link projection to current-value totals and position returns, and fail closed if a successor is ambiguous or units diverge.

A rejected historical association must remain rejected through subsequent identity fallbacks.

**Why:** A later ISIN-only fallback can otherwise bypass the earlier folio or lineage rejection and attach history to a different position.

Resolve complete correction/reversal chains before separating consumed current-position transactions from unmatched or exited history.

**Why:** Partitioning first can remove a replacement while leaving its predecessor in another group, reviving superseded purchases and creating phantom open balances. Unmatched history is not proof of an exit; only a reconciled zero balance supports exited-position cash flows.

An imported closing balance is not the starting balance for backfilled transactions dated through that statement. Those transactions can supply XIRR cash flows without applying their unit effect again.

**Why:** Entering genuine older redemptions after reconciling a newer statement deducted the same units twice. Correct transaction dates and amounts do not imply the current balance should change. The user confirmed that audited statement restoration corrected an affected saved balance; a future-write fix alone had not repaired it.

**How to apply:** Keep statement coverage separate from ledger cash-flow eligibility. Restore an affected balance only against authoritative owner/ISIN/folio/currency-matched statement evidence and a proved balance delta, with explicit review and append-only corrections. Expose unlinked legacy name variants during review; never silently merge or exclude them.

A reconciliation success must not imply that history is complete merely because the statement balance was restored. Same-name unlinked entries need explicit keep/reverse/not-this-fund decisions; names remain suggestions, not automatic identity proof.

Approved broker history on a non-Direct-Stocks holding must drive calculated XIRR across class lists, holding tables and portfolio summaries. Keep imported percentages separately identified as reported figures.

**Why:** A class-specific single-opening fallback can ignore approved dated purchases, while another table displays an imported percentage. Correct units and a passing history test do not establish return consistency.

**How to apply:** Use one scoped cash-flow calculation across the actual consumer endpoints, including recorded external payouts and correction chains. Verify endpoint wiring as well as the helper, and convert fraction/percentage units only at explicit display boundaries.

**Why:** A repeat review could keep only already-linked redemptions, leaving the original purchase unlinked and XIRR unavailable despite a success notification. Small omitted transactions can also fit within the existing unit-rounding tolerance, so balance agreement alone is not proof of complete history.

**How to apply:** Put unlinked suggestions before already-linked rows, validate both decisions and projected cash flows server-side, and test recovery from a previously partial review. Unchanged confirmed history should not accumulate new reversal/replacement generations on every review.

Reviewed broker applications must retain their original position association across a full exit and later re-entry, including when both cycles are eventually closed.

**Why:** Today's same-ISIN holding may be a fresh investment. Application evidence can contain both the old source and a new position, while its resulting snapshot can also retain a zero owner marker. Treating all three as interchangeable either transfers old cash flows into the fresh entry or rejects valid history.

**How to apply:** Resolve against the reviewed source evidence, exclude removal markers as candidates, and reconcile separately identified historical cycles to zero. Keep these as read-time projections rather than rewriting imported fills.

History screens must retain complete-chain supersession decisions when filtering down to one position, and distinguish reviewable conflicts from valid calculation inputs.

**Why:** A replacement can move outside the displayed position, leaving its predecessor looking editable if the screen resolves only its filtered rows. Hiding every conflicting direct link also removes the evidence needed for an explicit currency correction.

**How to apply:** Carry server-verified supersession into filtered views. Keep same-owner explicit conflicts visible with a warning and explicit review, but exclude them from XIRR until corrected.

A missing statement row does not invalidate a fully closed manual stock ledger with an explicit historical holding reference. Keep that ledger as a separate owner/book/currency-scoped cycle, never as a link to a replacement current holding.

**Why:** Historical holding rows can disappear while their permanent buys, sells and reviewed broker evidence remain. Rejecting the closed ledger solely because the snapshot row is gone creates false XIRR blockers; separately grouping its already-reviewed broker fills creates another empty blocker.

**How to apply:** Resolve the entire correction chain first and require a zero unit balance, valid flows and no conflicting identity. Missing sources are distinct from known sources rejected for ownership, folio, removal or lineage. Reviewed broker evidence must follow its exact manual cycle without adding another cash flow.

Raw database extracts are not the application's working ledger. Audits must apply approved manual-evidence links and removal exclusions before diagnosing duplicate sales or missing purchases.

**Why:** Raw broker fills remain immutable even after explicit reconciliation. Inspecting them without the application's read-time interpretation can falsely report an already-resolved duplicate.

**How to apply:** Reproduce the full storage projection before running quantity checks; distinguish saved-purchase fallbacks from independently reconciled transaction history.

Legacy copies with no security identifiers or position lineage may establish continuity only through a unique, exact owner/book/currency/folio/name/purchase-date/quantity/cost match. Human review is still required for name variants.

**Why:** Older copied statements lack stable identifiers, but restoring their actual histories is preferable to substituting current-position purchase summaries. Exact economic evidence is deliberately narrower than name matching; competing ledgers or explicit new-entry lineage must remain blocked.

A retained, independently verified original manual position can also prove a separate fully closed cycle without an ISIN when no current candidate exists.

**Why:** A complete zero-balance ledger against a valid original owner/book reference remains historical evidence after exit; absence of a current listing does not erase its earlier shares.

**How to apply:** Require validated original-source ownership and a complete zero-balance manual cycle; never use this exception to attach to a replacement position or override ambiguous, removed or foreign sources.

An explicitly approved obsolete fund transaction may be excluded from portfolio XIRR at read time without deleting evidence or adjusting the reconciled current balance.

**Why:** The user approved ignoring a specific orphaned, history-only purchase after confirming that the current position already reconciled independently. This approval does not permit excluding all older entries or treating them as closed investments.

**How to apply:** Bind the exception to the exact reviewed record and its unchanged financial facts, history-only mode and verified missing-source state. Resolve correction chains first; changed, relinked or replacement records need fresh review. Keep other unresolved history blocked and describe its actual link failure.

A reviewed missing-source stock purchase is an association, not an obsolete-history exclusion. Preserve its actual cash-flow date and amount even when the current register's saved purchase summary differs.

**Why:** The user authorized only the diagnosed stock history-link repair, with no transaction, balance or reconciliation changes. Discarding the purchase or substituting the register's summary would change its economic history rather than repair the association.

**How to apply:** Require the reviewed transaction fingerprint and a unique, scoped approved stock lineage. Apply the link only at read time; do not use names, bypass a known rejected source, or generalize it to other orphaned purchases. Verify effective corrected production evidence and count the original purchase once.

An isolated position replay does not establish that the displayed portfolio XIRR will recover. Compare the displayed family branch with the reviewed owner's scope, and replay its complete effective ledger before making that claim.

**Why:** A reviewed owner's purchase can sit outside the displayed family branch, while a different owner's same-company broker evidence remains separately counted. Additional saved entries can also invalidate a position that passed a single-purchase fixture.

**How to apply:** Keep identical company names across owners separate. Verify statement selection, full correction chains and broker evidence projections together; never remove competing entries merely to produce an available total.

Approval to reconnect stock history and review overlaps does not authorize replacing manual transaction amounts with broker net amounts.

**Why:** On 2026-10-05 the user approved a read-only continuity repair with saved balances and amounts unchanged. Broker evidence can overlap a manual trade while differing in charges; counting both is wrong, but silently changing the chosen cash flow is also outside that approval.

**How to apply:** Bind reviewed evidence to unchanged source facts, scope and a unique approved lineage. Preserve both originals, count the reviewed manual event once, and disclose that derived historical cost may differ from the saved statement summary. Removed holdings may support a separately verified closed cycle, never a revived position.

An approved broker-history repair may target an existing investment outside Direct Stocks. Preserve the approved destination category and protect the history in that actual portfolio rather than creating another current holding.

**Why:** Broker equity classification can differ from the existing wealth-register classification. Assuming every equity fill belongs in Direct Stocks can disconnect the real position or double-count its value.

**How to apply:** Require an explicit reviewed destination, preserve original ledger scope as audit evidence, and use the same destination in holding projections, ledger association, protection controls and mutation guards.

A sale rejected from one owner's confirmed history is not necessarily an invalid economic transaction. A subsequently supplied full history can establish that it belongs to another owner.

**Why:** A previously rejected sale was later explained by another owner's complete, quantity-reconciled purchase and sale history. Globally retiring that evidence would prevent the correct owner's history from closing.

**How to apply:** Require exact reviewed broker receipts and explicit ownership evidence. Apply the approved ownership association before owner-specific exclusion, retain original attribution for audit, and leave the first owner's confirmed history unchanged.

Confirmed financial history must be verified through the final consumer's filters, not only through an individual reconstruction calculation.

**Why:** Correct approved cash-flow reconstructions still appeared unresolved because a downstream report discarded reviewed entries lacking asset-class scope. Passing isolated reconstruction checks did not establish consistency across views.

**How to apply:** Include the report's actual classification and owner filters in the focused check. Derive missing scope only from the tenant-owned parent; do not guess classification or relax financial evidence guards.

Asset-class report exclusions must not strand the purchase side of an approved complete cycle after excluding its sales.

**Why:** A reviewed Alternatives destination removed the IRB sales from Direct Stocks while leaving individual purchase fills as unresolved stock positions.

**How to apply:** Respect the explicit reviewed owning asset class consistently across the complete verified cycle. Keep original transaction evidence unchanged; never generalize an exclusion to unverified cycles or other owners.

Switch integrity and current-position eligibility are separate checks. A reviewed switch counter-leg need not be a current holding in the destination asset register.

**Why:** An asset-specific holding resolver cannot establish that a historical counter-position is absent from every register. Its missing-source diagnostic can otherwise invalidate two intact, explicitly reviewed switch legs.

**How to apply:** Accept only exact audited pairs with unchanged owner, currency, identifiers, dates, units, amounts and correction evidence. Distinguish generated missing-source diagnostics from explicit identity rejections; preserve other blockers and never rewrite records to restore the calculation.
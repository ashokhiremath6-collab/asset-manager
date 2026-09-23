---
name: Alternative investment XIRR timing
description: Accounting boundary for interest, dividends, principal repayments, and terminal valuations
---

Coupon-bearing LRS holdings must not silently substitute a statement-reported or purchase-to-value return when effective dated history cannot support calculated XIRR. Category totals must respect the same unavailable-history result.

**Why:** a plausible negative annualized number can otherwise appear coupon-inclusive even though coupon coverage has not been established.

**How to apply:** keep reported returns separate, expose recorded net coupon receipts and the valuation cutoff, and describe missing receipts as unknown coverage—not evidence that no coupon was due. A floating-rate reference percentage is not a projected receipt.

Alternative investment XIRR treats investments/contributions as outflows and interest, dividends, distributions, withdrawals, and principal repayments as inflows. An explicit investment ledger replaces any inferred opening investment.

A PMS corpus addition is only a dated cash flow. Adding it to the prior corpus on the same date does not create an independent terminal valuation, so it must not calculate, carry forward, or display a new XIRR.

**Why:** Treating prior invested cost plus a same-day top-up as complete history produced a plausible synthetic XIRR and the history table mislabeled it as statement evidence.

**How to apply:** Record the contribution and projected corpus, but leave its XIRR empty. Use the next independent statement valuation with the complete active ledger for calculated XIRR; label corpus rows separately from statements.

Alternatives headline and category XIRRs require all included investments to have usable recorded cash flows, one currency, and a common terminal valuation date. Do not average individual rates or substitute statement-reported returns. Main returns use net receipts; keep reported and pre-tax comparisons separate.

An Alternatives ledger starting after a known purchase date is incomplete opening-history evidence, even if it contains an entry labelled Investment. Do not manufacture the missing opening flow or cap the resulting rate to conceal the problem.

**Why:** A misclassified receipt can become the entire investment basis and mathematically produce an enormous annualised return over a few days. This is a cash-flow coverage problem, not necessarily a numerical solver failure.

**How to apply:** Require opening contribution coverage or the explicitly disclosed saved-purchase basis below. Retain reported returns separately and correct misclassified receipts rather than treating them as investments.

A single Alternatives holding's saved dated purchase may provide the opening investment as a read-time calculation input when the active ledger has no contributions and no ambiguous capital withdrawals/repayments. Never persist a duplicate investment or add snapshot cost on top of an investment ledger.

**Why:** The user confirmed that the original purchase already exists in the imported holding and should not need re-entry. This is an evidence-based calculation assumption, not verification of complete transaction history.

**How to apply:** Clearly disclose the saved purchase amount/date and the assumption of no unrecorded intervening flows. Any explicit investment ledger takes precedence; ambiguous contribution or repayment histories require review. Correcting a misclassified investment to a distribution permits the saved purchase basis, but reversing an investment must not resurrect it implicitly.

Headline contribution and return totals must cover the full active recorded history, separately from valuation-date gain and XIRR inputs. Later transfers do not update an older statement valuation.

**Why:** A valuation-cutoff subtotal labelled “Total Inflows” made newly recorded contributions appear missing, despite their inclusion in the ledger footer.

**How to apply:** Show the full contribution/return totals, disclose the valuation-date subtotals and later transfer amounts, and keep gain/XIRR cutoff-bound until a newer valuation exists. Preserve a separately disclosed saved opening purchase when used for Alternatives; never fabricate a new closing value by adding transfers to an old statement.

PMS/Alternatives source ledgers remain append-only even for manually entered rows. Edits must create linked corrections, and financial consumers must select the active correction chain.

**Why:** Reconciliation protects the original evidence with database triggers; a visible Edit form and an UPDATE RLS policy do not mean an in-place update is permitted. Never disable those protections to make an editor save.

Missing cash-flow history must not hide independently saved purchase evidence or statement-reported XIRR. Keep reported rates explicitly labelled and separate from calculated rates in the holding list, not only inside details.

**Why:** Tightening XIRR eligibility previously left the Alternatives screen looking as though its saved purchase amounts and returns had been deleted. Valuation evidence and calculation eligibility are independent.

**Why:** Different valuation cutoffs and partial-history averages can look like a verified combined investment return even when payouts or remaining values are missing. Prefer explicit unavailable coverage.

**Why:** combining a payment with a terminal valuation dated before that payment misstates the remaining investment value and can materially distort or invalidate XIRR.

**How to apply:** choose terminal value by valuation date rather than upload time. Retain later payments in the ledger, but exclude them from XIRR until a newer statement establishes the post-payment remaining value. Keep all flow operations inside tenant database context because the ledger uses forced RLS.

Coupon-ledger reconciliation and coupon-schedule completeness are different claims. A return may be calculable from recorded receipts while the payment schedule remains unverified; do not require a coupon before the first payment date or interpret an empty coupon ledger as proof that none was due.

**Why:** Missing rate/schedule evidence cannot establish missed payments, and even a populated coupon ledger cannot establish that every contractual payment was captured. Treating a floating reference rate as fixed creates a different unsupported claim.

**How to apply:** Label holding and category returns as based on recorded cash flows, disclose schedule uncertainty, and keep statement-reported returns separate. Name-derived floating-rate identification is descriptive evidence only, not verified benchmark/spread/reset terms.

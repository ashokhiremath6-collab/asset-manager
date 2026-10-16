---
name: Portfolio working assumptions
description: User-authorised external-flow assumptions for an estimated consolidated month-to-month portfolio return.
---

For the current working overall-portfolio calculation, assume no new external contributions and treat investment movements as internal to the included consolidated portfolio. Assume expense withdrawals of ₹30 lakh per month until actual expense withdrawals are reconciled.

**Why:** The user explicitly requested treating the portfolio as a black box, with no external additions and ₹30 lakh monthly expenses, postponing actual withdrawal accounting.

**How to apply:** Label the result estimated and disclose the expense timing convention. Month-end withdrawal timing is a recommendation, not yet an independently verified payment schedule. For April–September, six assumed withdrawals total ₹1.80 crore. Use supported opening and closing portfolio values; do not invent missing boundary values or write assumed expense transactions into financial ledgers. Closing value must already reflect expenses; include withdrawals as positive investor receipts without deducting them again from closing value. Replace assumptions with actual dated external flows when the user requests reconciliation. This is a scoped working assumption, not a standing claim that all future flows are internal.

The user accepted the six-month working scenario and requested it be built: first-of-month controls denote prior month-end closing values, and assumed expenses are dated at each intervening month-end. The schedule remains an estimate, not verified payments.

For a mid-month closing request, use the selected day's closing position; retain the prior-month-end convention when the closing selector is the first of a month. Include assumed expenses only at month-ends already completed by that closing date.

**Why:** The user requested a 15 October valuation while the first-of-month-only controls still selected 30 September. Changing the established first-of-month meaning would silently change existing six-month estimates.

**How to apply:** Explain both date conventions beside the controls. Keep current Dashboard wealth separate as a comparison, not an override for historical closing values or coverage gaps.

**Rule:** For this Dashboard black-box estimate, the user explicitly permits corrected current-register values as unchanged-value assumptions when dated marks are missing. Existing dated boundary marks take precedence; carrying one available dated mark to the other boundary is preferable to introducing a different undated register value.

**Why:** Excluding investments without opening history substantially understated the displayed closing portfolio. The user approved labelled unchanged-value estimates, and clarified that deemed-market revaluations of property and private investments should be recorded through dated transaction entry.

**How to apply:** Keep this read-time policy out of strict historical reports and financial ledgers. Preserve corrections, ownership, currency, archived/exited status, known acquisition dates, valuation conflicts and dated FX. Do not force a target closing total. Property/private revaluations are full dated values, not cash flows or price-difference receipts. A read-time fallback must never overwrite a recorded revaluation.

**Rule:** The approved Dashboard unchanged-value estimate also covers LRS and Alternatives, including InvITs. LRS inventory must come from the canonical current register, not an additive combination of legacy Wealth Register and DBS observations.

**Why:** The user explicitly approved fixing these two classes' estimated coverage after a large discrepancy between the period subtotal and current wealth. The matching rounded discrepancy is a diagnostic lead, not proof or permission to force the total.

**How to apply:** Preserve supported, uniquely owner/account-matched dated values and evidenced full exits. Only missing boundaries use labelled unchanged-value assumptions. Alternatives fallback requires an actual saved valuation, not acquisition cost; native LRS values require boundary-date FX. Keep this policy out of strict historical reports and all saved financial records.

For this black-box estimate only, a canonical Wealth Register INR-only mark may be carried as an explicitly labelled unchanged INR-value estimate when its native valuation is absent. This does not verify a native holding or establish historical foreign-currency performance.

**Why:** Requiring a native mark excluded amounts already included in Dashboard wealth despite the user's approved unchanged-value approximation. Converting an already-INR mark again would be equally wrong.

**How to apply:** Restrict this exception to identified INR-only statement marks with a valid canonical INR amount and source date. Do not invent native amounts, apply FX to that INR mark, or extend the exception to conflicting ownership, invalid values or other review failures.

**Rule:** Saved IIFL monthly account reports are separate from manual valuation observations and must be inspected before declaring statement coverage absent.

**Why:** Monthly reports were present while the Dashboard only consumed the manual IIFL valuation adapter, incorrectly excluding valid account closing evidence.

**How to apply:** In the black-box estimate, use owner-scoped printed account totals at the nearest disclosed statement dates, replacing—not adding to—the same owner's IIFL holding rows. Preserve printed-total versus extracted-row residuals as disclosures, not extra assets. Do not infer complete external cash-flow history or mix IIFL with Promoter Investments.

**Why:** The user requested the six-month calculation after the month-end expense recommendation, then approved building the dashboard reconstruction rather than supplying a closing total manually.

**How to apply:** For 1 April–1 October use 31 March and 30 September values, with six expense receipts. Calculate on demand so historical reconstruction does not delay the current dashboard. Independent supported boundary values may be used without complete internal-flow history, but assumptions never bypass ownership, quantity, correction, FX or valuation coverage guards.

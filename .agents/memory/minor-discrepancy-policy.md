---
name: Minor financial discrepancies
description: Warn and continue for demonstrably immaterial discrepancies without rewriting evidence
---

Reviewed new demerger entries must not be blocked solely by an INR acquisition-cost difference below ₹2,000 when the reconstructed and saved share quantities match.

**Why:** The user approved fixing a demerger save blocked by a negligible cost gap despite already reconciled shares and trades. The existing accepted balance must remain the baseline, not be silently replaced by the replay.

**How to apply:** Retain the saved cost checkpoint and apply only the new action's allocation delta, identically in preview and save. Keep quantity, identity, history completeness and review-version checks. Do not waive material or unvalued foreign-currency differences, invent a balancing transaction, or save the allotment without the user's reviewed confirmation.

Quantity-mismatch regression fixtures must establish a monetary gap at or above the shared materiality threshold when asserting that XIRR is blocked.

**Why:** A synthetic fund fixture had a substantial-looking unit gap but a cash impact below ₹2,000. The existing engine correctly allowed it; making the adapter stricter would have violated the approved policy.

**How to apply:** Size the mismatch using the fixture's terminal unit value. Test immaterial gaps separately rather than treating every unequal unit count as a blocking error.

Financial balance differences strictly below ₹2,000 must not block app operation or XIRR, and should not surface as routine warnings. Preserve the recorded cash flows, balances and audit evidence.

**Why:** On 2026-10-08 the user explicitly instructed ignoring differences below ₹2,000, including for XIRR, because negligible flags and rounding discrepancies cluttered and blocked the app.

**How to apply:** Value a unit gap using the authoritative terminal valuation or mark and apply the same strict threshold to calculation and display. Exactly ₹2,000 remains material. Do not silently change quantities, costs, dates or cash flows, and do not invent a balancing transaction. Unknown pricing, foreign-currency values without verified INR conversion, missing identities, missing acquisition history, invalid amounts/dates and incomplete statement coverage cannot be presumed immaterial. Numerical materiality is not permission to waive write-time approval or review fingerprints.

The user explicitly extended this materiality policy to PMS statement cost-plus-gain reconciliation during imports. Demonstrably sub-₹2,000 INR total differences must not prevent parsing or saving; retain each original reported amount.

**Why:** On 2026-10-12 a 29-paise reconciliation gap blocked a Girik statement, and the user repeated that small real-world reconciliation differences must not become blockers.

**How to apply:** Apply the same monetary boundary in both preview and save validation, comparing at paise precision. Preserve incomplete-report, invalid-value, ownership and initial-capital safeguards.

Material discrepancy notices should include an actionable correction path, not just a warning.

**Why:** The user explicitly requested a clear route to rectify discrepancies after approving warning-based output.

**How to apply:** Show the conflicting records, direct users to the relevant existing editor, preserve source evidence, and refresh the calculation after a successful correction. Do not imply that legitimately different dates must be made equal.

For the approved Digital India restoration, omit the insignificant cost and unit-difference notices from the main fund banner while preserving underlying evidence and applying the shared materiality policy to XIRR and history display.

**Why:** The user repeated that minor flags must not clutter or block the app and explicitly extended the instruction to XIRR.

**How to apply:** Keep the saved position and original purchases unchanged. Use actual dated purchase flows and the actual terminal value for XIRR; allow the demonstrably sub-threshold unit gap without forcing re-reconciliation. Suppress only the immaterial warning, not unrelated or unmeasurable errors.
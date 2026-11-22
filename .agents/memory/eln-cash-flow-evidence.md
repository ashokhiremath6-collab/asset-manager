---
name: ELN cash-flow evidence
description: User's amount-only accounting rule for equity-linked notes.
---

**Headline rule:** The user explicitly confirmed that excluding ELNs from overall LRS XIRR is correct and instructed us not to change that logic.

**Why:** The approved portfolio return excludes ELNs. A flat-value calculation was a one-off question, not approval to change the app's calculation.

**How to apply:** Keep ELN cash flows and terminal values out of overall LRS XIRR. Do not extend that exclusion to portfolio values or the Movement bridge; those are separate.

**Rule:** The user clarified that their ELNs have no quantities, just an amount invested. Missing quantities alone are not a reason to flag an ELN for review.

**Why:** The notes are amount-based investments. Applying stock quantity or unit-price checks to those cash flows raises misleading warnings.

**How to apply:** When implementing ELN XIRR, use actual dated cash amounts and documented terminal value. Do not manufacture units, prices, fees, or missing dates. The currency and timing of actual amounts still matter; preserve recorded evidence and keep the separate face-value rule for the Movement bridge.

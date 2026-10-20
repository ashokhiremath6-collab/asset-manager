---
name: Portfolio health scope and financial basis
description: Bounded AI health review, Dashboard-total parity and cross-instrument overlap requirements.
---

AI portfolio assessments must use the selected Dashboard scope and canonical total, never independently reconstruct wealth from partial snapshot/register lists. Do not hard-code a reported wealth amount; it changes with valuations. Asset-class amounts must reconcile before generation, and percentages must use that same denominator.

**Why:** The user found an AI answer using roughly ₹311 crore when the Dashboard portfolio was roughly ₹370 crore. Correcting only the displayed headline would leave the exposure percentages wrong.

**How to apply:** Use the Dashboard's current valuation policy, disclose the saved analysis basis, and distinguish older reports from newly generated answers. Do not invent a balancing asset or let sampled holdings define whole-portfolio totals.

The health review is bounded to allocation, concentration, liquidity, currency, valuation coverage, and cross-instrument stock/sector overlap, using recorded data rather than open-ended research.

**Why:** The user requested a defined stopping point and specifically added overlapping stock or sector exposure through different instruments.

**How to apply:** Show combined proportional exposure through direct holdings, funds, ETFs and PMS only when underlying holdings and dates are available. Never infer stock exposure from instrument names or mandates, never double-count wrappers plus underlying holdings, and disclose incomplete look-through coverage. No unsupported health score, guessed return, or target-allocation recommendation.

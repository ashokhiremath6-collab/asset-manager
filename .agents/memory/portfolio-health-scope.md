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

Keep the six-check health assessment deterministic rather than dependent on an unconstrained model response. Exposure percentages describe identified amounts divided by whole-portfolio wealth, not the percentage of an unknown equity universe that has been covered.

**Why:** A bounded review must have a real stopping point and reproducible financial arithmetic. An investment account's total or currency alone cannot establish underlying stocks, sector mix, liquidity restrictions, or economic currency exposure.

**How to apply:** Reuse scoped Dashboard evidence; do not independently rebuild positions or trigger web searches. Attribute wrappers only through dated, exact-identifier-linked constituents; retain residuals as unattributed and reject inconsistent weight/value groups instead of rescaling them. Existing public holdings caches may be read, but missing cache data must remain explicit rather than prompting background searches.

Missing classifications do not establish low technology exposure. The investor explicitly reports substantial technology exposure.

**Why:** An analysis treated a small identified subset and zero classified sector coverage as grounds to question the investor's technology exposure, despite recorded foreign shares and tech-linked notes.

**How to apply:** Use the full dated instrument inventory, not just top-five display rows. Separate qualitative issuer/theme recognition from calculated sector amounts; structured-note underlyings establish linkage, not equal weights or direct stock ownership.

Rebalancing advice must examine the entire recorded portfolio and every available constituent, not only the five largest stocks. Top-five/top-three limits are presentation only.

**Why:** The user explicitly rejected top-five-only analysis and requested whole-portfolio rebalancing advice.

**How to apply:** Supply all aggregate identified exposures and recorded instruments to the analysis. Give evidence-backed prioritized recommendations, disclose missing look-through, and keep exact trade sizes conditional on agreed objectives rather than inventing target weights.

---
name: Triveni Power pre-listing estimate
description: Narrow approval to use current Triveni Power price when historical prices are unavailable.
---

Triveni Power may use its current observed unit price for a selected historical boundary where a historical quote is unavailable, explicitly labelled as an estimate.

**Why:** The user explained that Triveni Power was listed later and expressly requested assuming the same price as the current price. Missing public history must not unnecessarily exclude its already-owned shares.

**How to apply:** Restrict to the exact Triveni Power ISIN and the existing owner/book-linked position. Apply the price only to independently reconstructed shares, preserving allotment, eligibility and exit rules. Prefer genuine available historical quotes. Preserve the actual price observation date and disclose the assumption; never generalize future-price estimates to other stocks or funds, invent shares, or rewrite saved financial evidence.

Supply the same current dated mark to the historical calculator from both asset-section and portfolio callers, including when both requested boundaries are historical.

**Why:** A shared calculator alone did not provide parity: the section supplied its current-mark map but the portfolio caller omitted it, silently disabling the approved estimate and excluding the three owner positions.

**How to apply:** Share the evidence-loading path as well as the calculation. Keep the real observation date and test separate owners, missing marks, and unrelated securities.

---
name: Universal XIRR adapters
description: Cross-asset rules for calculated-versus-reported performance without duplicating source ledgers
---

**Rule:** Each asset class keeps its authoritative ledger. A read-time adapter normalizes dated investor cash flows, tax treatment, terminal valuation/date, reported XIRR, currency, and coverage into one comparison model. Never copy those records into a parallel universal transaction table.

**Why:** source ledgers have different correction, evidence, and accounting rules. Duplicating them creates drift, while value-weighting per-holding returns produces a number that is not a true portfolio XIRR.

**How to apply:** Calculate one XIRR from the combined dated flows for the requested asset boundary. Investments are negative; withdrawals, distributions, income, and repayments are positive. Add a calculation-only terminal valuation. Compare a reported return only when it belongs to that same terminal statement/date.

If complete dated history or a trustworthy terminal valuation is missing, show “Calculated XIRR unavailable—complete history required.” Do not infer missing flows from purchase value. Any malformed active authoritative flow invalidates the calculation; never skip it and claim complete coverage. Keep currencies isolated, and retain flows after the terminal date in the ledger while excluding them until a newer valuation exists.
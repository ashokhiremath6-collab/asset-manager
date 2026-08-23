---
name: Period performance report
description: Availability and cash-flow rules for the two-date money-weighted IRR report
---
- Ledger rows with `reversalOfTransactionId` set are undo rows: inverse action, negated amount, SAME-sign (positive) charges. Any consumer turning ledger rows into cash flows must use the **negation of the forward formula** applied to the row's own fields — applying the forward formula to the row's action double-counts instead of cancelling.
- **Why:** an undone BUY is stored as a SELL with negative amount; treating it as a normal SELL yields another negative flow, so original + undo reinforce and corrupt IRR/gain.
- Boundary absence is only zero with evidence: an identity with trades between a statement date and the boundary but **absent from that statement** is unknown at that boundary (opened in the gap → its buy flow is outside the period, so a zero start fakes a gain). The traded-after check must cover absent identities, not just ones present in the snapshot.
- Equity/MF/foreign XIRR flows anchor at the requested period boundaries (a ≤7-day-stale historical price IS the boundary value — last trading day); PMS anchors at actual statement dates, disclosed as warnings.
- PMS cash flows inside the requested period but after the last accepted statement make the row explicitly unavailable — the measured window would silently ignore real money movements.
- Report fetch is explicit (Compute IRR button) since it may hit historical price APIs — allowed for on-demand reports, matching the gains-statement precedent.

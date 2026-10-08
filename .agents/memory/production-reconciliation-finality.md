---
name: Production reconciliation finality
description: Scope boundary for portfolio integrity reviews and subsequent approved repairs.
---

Reconciled positions in production are final. A portfolio integrity review does not authorize re-reconciliation; subsequent repairs must be confined to the exact review items and actions the user approves.

**Why:** The user explicitly required a read-only, one-time review before approval and prohibited re-reconciling anything outside the approved list.

**How to apply:** Separate detection from mutation. Preserve transaction evidence and correction chains, distinguish missing references from valid exited history, and compare the reviewed financial facts again before applying any approved repair. Calculation changes do not authorize rewriting reconciled units, balances, or unrelated history.

The user approved separate closed-history treatment only for the reviewed fully exited liquid ETF cycle. This authorizes retaining that ledger independently of current holdings, not editing transactions, relinking it to a current position, reopening a holding or changing a balance.

**Why:** The user explicitly approved this treatment only as the first individual step. The remaining integrity items and broader XIRR/summary changes have not been approved.

**How to apply:** Check the exact records against the original review before acting. Do not extend this approval to other missing-reference histories or interpret it as blanket approval for the later calculation changes.

The reviewed Coromandel Engineering position is fully exited. Do not recreate a current holding or link the sale to another current position merely to resolve its missing reference.

**Why:** The user explicitly confirmed that the sale disposed of the entire holding.

**How to apply:** Separate confirmed exit status from evidence for dated acquisitions and XIRR. Exit confirmation alone does not authorize inventing purchase facts.

The user subsequently supplied and confirmed the acquisition details and approved this Coromandel closed-history repair only. Use those confirmed facts as explicitly labelled read-time historical evidence, bound to the unchanged original sale and ownership; preserve the original cost/gain fields as audit evidence rather than competing active calculations.

**Why:** The user authorized this individual repair while requiring current positions and balances to remain final. A calculation repair must not silently become a new holding, financial rewrite or permission to resolve other items.

**How to apply:** Fail closed if the source or correction chain changes, keep the history separate from later entries, and distinguish removal of the missing-purchase blocker from availability of mid-holding-period prices. Do not claim production resolution until the updated code is published and live behavior is verified.

The reviewed Dr Agarwals sales fully exited a separate older position; they are not reductions of the reconciled current positions.

**Why:** The user explicitly confirmed this separation. Matching sale and purchase quantities across different original holding references does not authorize combining their history.

**How to apply:** Keep the exited sales separate from current positions and the separately reviewed purchase. Obtain acquisition evidence or explicit item-specific assumptions and repair approval before changing its historical calculation; saved sale average costs are not dated purchase evidence.

The user said the older Dr Agarwals acquisition history is unavailable and authorized an assumed purchase date. This is permission to use a disclosed date assumption, not confirmation of an actual acquisition date or purchase cost.

**Why:** The user explicitly requested a presumed date instead of supplying purchase evidence. Treating that as verified history would misstate the certainty of the return.

**How to apply:** Label any resulting XIRR as estimated. Obtain separate approval before using the sales' recorded average cost as an acquisition-cost estimate; do not reuse another position's purchase or conceal the assumptions in verified returns.

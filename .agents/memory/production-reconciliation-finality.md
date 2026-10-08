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

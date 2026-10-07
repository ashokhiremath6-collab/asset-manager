---
name: Production reconciliation finality
description: Scope boundary for portfolio integrity reviews and subsequent approved repairs.
---

Reconciled positions in production are final. A portfolio integrity review does not authorize re-reconciliation; subsequent repairs must be confined to the exact review items and actions the user approves.

**Why:** The user explicitly required a read-only, one-time review before approval and prohibited re-reconciling anything outside the approved list.

**How to apply:** Separate detection from mutation. Preserve transaction evidence and correction chains, distinguish missing references from valid exited history, and compare the reviewed financial facts again before applying any approved repair. Calculation changes do not authorize rewriting reconciled units, balances, or unrelated history.

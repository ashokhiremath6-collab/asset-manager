---
name: Cross-class asset moves
description: Integrity rules for reclassifying a holding from one asset register to another.
---

Cross-class moves must create the destination from the source's correction-overlaid effective values and archive the source from current views in the same database transaction. Preserve tenant, owner, currency, dates, valuation, reported return, meaningful notes, and the original source evidence.

**Why:** A create-then-delete UI sequence can fail halfway and double-count the asset; deleting the source loses audit lineage; reading the raw imported row can discard audited corrections. The user explicitly requires all history to survive and then follow the destination section's native accounting rules.

**How to apply:** Lock by tenant and source record, reject destination duplicates, project active dated valuations and complete correction/reversal cash-flow chains into the destination's native ledgers, relink related trade evidence, then archive the source from current totals before commit. Keep original source and correction rows as immutable audit evidence. A malformed, contradictory, or ambiguous history row must roll back the whole move—never omit, invent, or double-count it.

Destination identity uniqueness must be normalized and database-enforced, not just checked before insert. Source and destination “current” status policies must also agree so a move cannot change net worth solely because the status label changes.
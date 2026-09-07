---
name: Cross-class asset moves
description: Integrity rules for reclassifying a holding from one asset register to another.
---

Cross-class moves must create the destination from the source's correction-overlaid effective values and remove the source in the same database transaction. Preserve tenant, owner, currency, dates, valuation, reported return, and meaningful notes.

**Why:** A create-then-delete UI sequence can fail halfway and double-count the asset; reading the raw imported row can also discard audited corrections.

**How to apply:** Lock by tenant and source record, reject destination duplicates, insert the destination, then delete the source before commit. If dated cash flows or valuation observations exist, move their append-only history safely or block the reclassification explicitly—never orphan it silently.

Destination identity uniqueness must be normalized and database-enforced, not just checked before insert. Source and destination “current” status policies must also agree so a move cannot change net worth solely because the status label changes.
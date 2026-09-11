---
name: Purchase date persistence
description: Distinguish missing source dates from saved correction dates when diagnosing disappearing dates.
---

Do not infer that publishing deleted purchase dates just because a table displays blanks. Compare the source record, effective correction history, and rendered value separately before proposing recovery.

**Why:** During a reported cross-section date loss, private-investment dates remained in both source records and audited corrections while other sections had no saved source dates. A missing edit control was also distinct from persistence.

**How to apply:** Verify a successful date save by reading its authoritative stored representation, respect investmentDate versus purchaseDate mapping, and never fabricate missing historical dates or overwrite surviving corrections.
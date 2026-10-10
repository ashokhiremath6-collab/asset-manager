---
name: Purchase date persistence
description: Distinguish missing source dates from saved correction dates when diagnosing disappearing dates.
---

Do not infer that publishing deleted purchase dates just because a table displays blanks. Compare the source record, effective correction history, and rendered value separately before proposing recovery.

**Why:** During a reported cross-section date loss, private-investment dates remained in both source records and audited corrections while other sections had no saved source dates. A missing edit control was also distinct from persistence.

**How to apply:** Verify a successful date save by reading its authoritative stored representation, respect investmentDate versus purchaseDate mapping, and never fabricate missing historical dates or overwrite surviving corrections.

For LRS, the user explicitly reported that purchase dates were visible before the September DBS statements were imported.

**Why:** A newly displayed statement position can lose continuity with previously saved dates without the historical date having been deleted.

**How to apply:** Treat this as a reported import regression. Check the previous position and its effective corrections before asking the user to supply purchase dates again; any production restoration still requires exact identity matching and scoped approval.

Recover a missing LRS display date from retained evidence without creating a replacement purchase or relinking transactions merely to populate that date.

**Why:** The user requested recovery from earlier saved records because they may not remember the dates, while confirmed production financial history remains final. A purchase date is not proof of complete XIRR coverage.

**How to apply:** Keep date continuity separate from cash-flow reconciliation; require the same owner, exact account and security identifier, preserve corrections, and leave conflicts unresolved rather than selecting a convenient date.

A supplied purchase date and unit price authorize a purchase-basis correction, not reconstruction of a complete transaction history.

**Why:** The user supplied those facts to resolve a missing LRS date, without supplying original purchase quantity or intervening transactions.

**How to apply:** Scope the correction to the reviewed position; preserve units, dated trades and source evidence. Do not create synthetic purchase transactions from remaining units.
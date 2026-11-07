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

Fund subscriptions are acquisition-date evidence, but adding them to a date lookup does not authorize feeding them into stock quantity/cost projections or treating a later non-cash exchange as a new purchase.

**Why:** LRS Alternatives use SUBSCRIPTION rather than BUY; a BUY-only display lookup omits their dates. Older identifier-less manual date corrections can also differ from statement transaction dates.

**How to apply:** Keep acquisition-date evidence read-only and separate from accounting. Preserve explicit current-row dates; obtain review before associating identifier-less historical corrections with newer securities.

For the reviewed Jupiter and Pictet LRS funds, the user chose to retain the previously saved manual purchase dates rather than substitute statement subscription dates, including Pictet after its Cash-to-Acc exchange.

**Why:** The displayed purchase date was explicitly reviewed separately from the original transaction dates; a difference does not authorize rewriting cash-flow history.

**How to apply:** Apply only the approved date associations within their owner/account/currency scope. Keep statement transaction dates, financial amounts and XIRR cash flows unchanged.

A supplied purchase date and unit price authorize a purchase-basis correction, not reconstruction of a complete transaction history.

**Why:** The user supplied those facts to resolve a missing LRS date, without supplying original purchase quantity or intervening transactions.

**How to apply:** Scope the correction to the reviewed position; preserve units, dated trades and source evidence. Do not create synthetic purchase transactions from remaining units.
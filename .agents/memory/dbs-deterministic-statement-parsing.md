---
name: DBS deterministic statement parsing
description: Trust-boundary rules for supported DBS Consolidated Investment Statement layouts.
---

Supported DBS statement layouts must be parsed locally from positioned PDF text before any AI extraction. Once the layout is recognized, incomplete parsing is a no-staging error and must never fall back to AI.

Readable unfamiliar security movements may retain an unresolved classification for interactive review when the printed code, dates, quantity and description are complete. They must remain review-only, without inferred cash flows.

**Why:** A securities exchange can include an outgoing fund code absent from closing holdings; rejecting that classification prevented an otherwise complete monthly statement from reaching review.

**How to apply:** Distinguish missing essential row data from an unknown economic interpretation. Keep all physical legs and existing reconciliation guards; do not infer a purchase, sale or cash payment from “Securities exchange.”

Treat a confirmed securities exchange as a paired non-cash movement, not a cash purchase/sale or a knock-in.

**Why:** The DBS Pictet cash/accumulation-class conversion prints two security legs but no settlement amount. Generic purchase/sale review options misstate that evidence.

**How to apply:** Require both same-reference, same-date and same-currency legs with explicit opposite directions. A closing-leg classification may carry to its reviewed outgoing counterpart, but do not invent cash or transferred tax cost.

**Why:** The PDFs are readable, but model structuring caused multi-minute timeouts. More importantly, a second extraction must not be allowed to mask a missing holding, transaction, subtotal, balance, or physical cash/security leg.

**How to apply:** Account for every eligible positioned row, match parsed reporting-currency coverage to printed classification subtotals, reproduce printed cash balances, preserve separate physical legs and sold-to-zero classifications, and reject layout drift or ambiguous fund types. Use AI only for genuinely unrecognized layouts. Never commit a private statement as a fixture; use sanitized positioned-page regressions.

Use alternative printed identification marks to tolerate DBS layout changes, not company-name similarity or forced acceptance.

**Why:** The user explicitly requested recognition through other identification marks so normal reporting-format changes do not produce false errors.

**How to apply:** Prefer exact ISIN evidence, then unambiguous printed security codes within the same owner/account. Normalize explicit labels and known annotations without changing original evidence; retain significant ticker punctuation and account digits. Anchor supported table translations to several consistent headers, never one guessed column. Complete ISIN evidence outranks a shared ticker; code-only ambiguous matches and contradictory identifiers still require review. Totals, dated movements and final transactional reconciliation remain mandatory.

For generated PDF fixtures, leave roughly 20 points of vertical separation between logical text rows. **Why:** PDF text extraction can merge closely spaced rows into one tab-delimited line even when the positioned-row extractor separates them, causing a direct parser test to pass while the upload route rejects the same PDF. **How to apply:** Exercise both the positioned parser and the actual PDF upload path when adding a supported-layout regression.

Keep generated fixture font metrics and horizontal cell gaps consistent with the target layout.

**Why:** PDF.js may join touching adjacent cells even when they are separate PDF text objects. A readable quantity can become part of the description, so manually positioned fixtures alone do not establish upload coverage.

**How to apply:** Check the rendered text extraction as well as the positioned fixture. Do not relax financial column or subtotal checks to accommodate a malformed synthetic PDF.

Some DBS cash tables print "Pending settlement transactions" after "Balance in your favour"; those rows are not part of the closing cash balance. A redemption security row can omit its settlement amount while the same statement's cash table prints the credit. **Why:** Pending credits cannot be counted in the closing cash or current security position, but an exact one-to-one settled cash leg is authoritative evidence of the redemption payment. **How to apply:** Link only an unambiguous settled cash credit with the same reference, currency and value date; preserve that provenance. If no such leg exists, keep the amount unavailable rather than assuming zero. Repeated table/account headings across a page break must not reset pending state, and pending headings must terminate the preceding transaction block.

A printed settlement amount does not make a pending purchase settled.

**Why:** DBS can print both a pending note purchase and its cash debit with an October value date in a September report, without including the note in September closing holdings.

**How to apply:** Retain both physical pending legs and their printed amounts as evidence, but do not count them in closing quantity, cash, or XIRR until settlement is evidenced. Validate the full normalized preview, not only the positioned extraction.

An ELN/FCN knock-in may terminate the note by delivering shares, while a knockout may return principal and coupon. **Why:** A security movement without a printed cash settlement does not prove a cash receipt, and delivered shares do not prove a cash-funded purchase. **How to apply:** Ask the reviewer about ambiguous statement rows; keep source evidence and reviewer reasoning distinct from confirmed cash or cost basis. A share delivery can explain units, but return history remains unavailable until its economic basis is evidenced.
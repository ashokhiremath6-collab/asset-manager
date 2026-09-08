---
name: LRS manual register
description: Manual valuation authority, evidence-preserving removals, and independent LRS position identity.
---

LRS removal is a current-view exclusion, not a sale or destruction of statement/trade evidence. Excluded rows must still carry their effective corrected owner, account, and instrument through snapshot selection and DBS supersession before being hidden.

**Why:** hiding the row too early resurrects an older Wealth Register holding; ignoring its ownership correction can resurrect another owner's older snapshot. Corrections may update the exclusion's identity but must never restore its quantity or current value.

**How to apply:** exercise corrections plus multiple owners, multiple snapshots, and overlapping DBS/Wealth Register evidence whenever changing current-value selection.

Manual positions are independent even when name and owner match. A backdated edit is an explicit replacement, not an older market observation. Dated manual values remain authoritative over live quotes.

**Why:** name-based dedup and date-based revision selection can silently omit separate positions or their latest correction.

**How to apply:** preserve this rule consistently across LRS, Dashboard, and every Family Summary dedup stage, including the final family slice markers.

Manual BANK CASH in LRS does not mirror a Bank Cash account. It represents an independently entered foreign balance.

**Why:** automatic mirroring without account identity could double-count a balance already recorded in Bank Cash.

**How to apply:** retain the UI warning not to enter the same balance in both modules; do not infer account linkage from a display name.

LRS purchase/sale history is record-only. Adding, correcting, or removing historical transactions must not change current units, invested/current values, or performance calculations. Investment-value corrections are a separate, explicit operation.

**Why:** the user explicitly chose to leave the existing portfolio figures unchanged while recording history, and requires manually correcting misread information.

**How to apply:** keep history corrections separate from the valuation-changing trade writer. Preserve original imported evidence, associate records by exact investment identity, and require investment type and a previously created advisor before entering history.
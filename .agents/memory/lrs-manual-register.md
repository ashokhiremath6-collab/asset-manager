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

LRS purchase, sale, and dividend history feeds calculated XIRR but must not change current units, invested/current values, or bank balances. Dividends contribute the net receipt after withholding tax on the payment date. Investment-value corrections remain a separate, explicit operation.

**Why:** on 2026-09-08 the user clarified that the history must be used for XIRR, overriding the earlier exclusion from performance. Existing balance figures must still remain unchanged, and misread information must be manually correctable.

**How to apply:** keep history corrections separate from the valuation-changing trade writer. Use effective dated revisions exactly once for XIRR, preserve original imported evidence, and flag incomplete history rather than infer cash flows from invested values. Require investment type and a previously created advisor before entry.

One save intent must produce one cash-flow record, even when clicked repeatedly or retried after a lost response. Do not deduplicate by date, price or amount: separate genuine transactions can be identical.

**Why:** the user reported one entry appearing three times. Request replay protection must distinguish transport retries from separate intended trades.

Deletion markers must retain legacy evidence without being validated as new, active trades.

**Why:** an imported zero-unit row was visible but could not be removed because active-trade quantity validation also rejected its deletion marker. Never invent a positive quantity just to satisfy that validation.
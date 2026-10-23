---
name: Reviewed settlement amounts
description: Keep approved actual cash amounts consistent between transaction history and XIRR.
---

When an item-specific repair is approved against actual cash evidence, the displayed effective history and XIRR must use the same approved cash amounts. Do not reconstruct those amounts by multiplying a rounded quoted unit price by quantity.

**Why:** Rounded prices can produce different totals from the actual settlement, making a correct calculation disagree with the history shown to the user.

**How to apply:** Preserve original audit evidence, explicitly identify the reviewed cash amount, and apply the same guarded projection to both history display and calculations. Later user corrections must not be overwritten by stale reviewed facts.

Exact reviewed cash must survive PostgreSQL REAL rounding. For protected-history replacement, retain the submitted cash precision in the signed protection receipt rather than freezing the rounded database return.

**Why:** A large settlement can lose paise when stored in a float32 column, even when the user entered the exact total.

**How to apply:** Test the saved receipt and reloaded effective history, not only the submitted payload. Never recalculate actual settlement from rounded per-share prices.

---
name: DBS reconciliation parity
description: Rules preventing a green DBS statement recheck from disagreeing with final import.
---

DBS statement preview, recheck, and final confirmation must use the same entity → portfolio → snapshot → holding evidence boundary.

**Why:** A recheck once searched all tenant LRS portfolios while confirmation correctly scoped evidence to the selected entity. Separately, asynchronously committed browser receipt state caused a green review to fail final confirmation; passing the immediate recheck response directly was confirmed to resolve it.

**How to apply:** Centralize evidence scoping and make reconciliation accept only already-scoped evidence. Bind a successful recheck to the exact server-side parse session, selected sections, transaction row IDs, and effective entity selections using an opaque server-issued receipt. Final confirmation must perform an immediate authoritative recheck and pass that response's receipt directly into confirmation rather than relying on asynchronously committed UI state.

Never weaken or remove the final reconciliation inside the import transaction.

**Why:** The predecessor database state can change after the user rechecks.

**How to apply:** Confirmation must validate the receipt and then rerun reconciliation under the import lock. If the equation fails, report opening, selected movement, closing, and difference for each instrument or cash account.

Import historical DBS statements in date order rather than inferring intervening movements from later closing balances. Cashless corporate-action share changes require an explicit statement transaction; ticker changes can retain identity when both statements print the same ISIN.

**Why:** An April-to-August comparison made a documented July split look like an unexplained share increase, and skipped months hid real cash movements. A zero-cash split and an unchanged ISIN are evidence; a changed valuation or name alone is not.

**How to apply:** Keep the mismatch block for missing monthly statements. Check the preceding statement's holdings and cash balance, account and classification, transaction selection, and printed corporate-action rows before changing the reconciliation rule.
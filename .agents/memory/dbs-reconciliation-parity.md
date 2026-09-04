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
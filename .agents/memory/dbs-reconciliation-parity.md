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

April 2025 is the user-approved reconciled starting position for DBS history. No reconciliation against pre-April 2025 statements is required or requested. Its printed section totals must match the statement total, and all sections and transactions must be included; later months use that closing position as their predecessor. Retain older statements as evidence without using them as an opening.

**Why:** The owner explicitly chose April 2025 as the starting date and does not want pre-April 2025 reconciliation; comparing a 2025 statement to an isolated 2022 statement creates a false gap failure.

**How to apply:** Treat the April 2025 mark as a verified opening, not proof of any pre-April flows. For 2025-onward movement reconciliation, exclude older snapshots even when they are the most recent saved record for a particular account or classification. Do not infer cash flows to explain the missing years.

An unchanged holding can be reclassified between DBS statement sections without any transaction. Do not interpret its disappearance from the old section as a redemption.

**Why:** A live fund remained at exactly the same units while DBS moved its printed classification. An old-section-only predecessor search falsely reported those units as missing.

**How to apply:** Match the exact owner-scoped account and security identifier across the whole physical predecessor statement, not only its section heading. Peer section snapshots must have the same source-document identity and date; ambiguous predecessors or destinations stay blocked. Reconcile incoming opening units plus actual selected movements against the destination's closing units. An unchanged transfer out of a section requires either the immediately preceding month-end statement or verified intervening evidence, and its destination must be selected. Never invent a sale or borrow another owner's opening.

DBS reporting-layout changes can put Mutual Fund positions under Equity and rename Alternatives Fund to Alternatives.

**Why:** The August-to-September layout change produced zero-opening mismatches even though the saved predecessor contained the exact identifiers and unchanged quantities.

**How to apply:** Treat the section heading as reporting metadata, not the security's identity. Follow exact dated position evidence across the heading change without changing saved holdings, guessing flows, or weakening final transactional checks.
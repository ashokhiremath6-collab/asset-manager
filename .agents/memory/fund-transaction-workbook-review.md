---
name: Fund transaction workbook review
description: Guardrails for importing mutual-fund transaction spreadsheets lacking investor and folio identity
---

An AMC transaction sheet with scheme, description, date, NAV, units and amount may contain real transactions but no owner, PAN, folio or ISIN. Never assign it by filename or scheme name alone; require explicit selection of the current holding and owner. Match manually entered rows one-to-one by side, date, units and rounded economics so a repeat import neither drops distinct split redemptions nor duplicates saved rows.

A later spreadsheet may start after manually recorded transactions for the selected holding. Count the earlier effective unit movements toward reconciliation without expecting those rows to be repeated in the file; unmatched saved transactions within or after the file's period still block import.

**Why:** MF Central downloads can begin in 2023 even though the owner entered 2022 purchases manually. Treating those earlier purchases as unlisted file rows prevents a valid import and can tempt a duplicate position.

**How to apply:** This carry-forward is only for the selected same-position ledger; do not infer a cross-portfolio link from a scheme name. Preserve earlier rows and require the combined units to reconcile against the current holding.

**Why:** In a real workbook, 40 switch-ins and six redemption lines included two separate lines for each of two SWP installments. The existing holding agreed with the file through its dated closing statement, but two later redemption lines were not yet reflected. Treating every new row as history-only would leave the current balance too high; applying every historical row would double-count the statement.

**How to apply:** Require either a current balance that already reconciles to the complete source, or a proven bridge from the dated authoritative statement balance plus existing applied trades. Only still-missing post-statement redemptions may alter current units; older lines are history-only. Keep source switch-ins unpaired until matching source-fund evidence is available; do not claim complete cross-fund performance from a one-sided switch.

Pasted transaction histories may start at an installment number greater than one and include a negative "insufficient balance" line followed by an otherwise identical positive purchase. Treat the exact same-scheme, same-date, same-units/NAV/amount pair as net zero, not a redemption and purchase; reject unmatched or ambiguous reversals.

**Why:** A supplied text history began at installment 11 and included such a pair. Neither its private header nor the partial transaction sequence establishes the current folio or a complete balance.

**How to apply:** Do not infer ownership from the text header. Flag incomplete coverage, require explicit holding/owner selection and unit reconciliation, and never import a partial history merely because the individual rows parse.

A dated opening-unit statement is a position fact, not a purchase. It can establish the starting quantity for a partial history only when the selected owner and holding, date, source reference and intervening unit movements reconcile to the current holding. Do not derive an acquisition amount or lifetime XIRR from it.

**Why:** A statement beginning partway through an installment sequence can prove how many units existed but cannot identify their original cash flows or cost.

**How to apply:** Keep the opening evidence distinct from transaction cash flows, show the residual unit gap explicitly, and leave pre-opening performance unavailable unless separate earlier cash-flow evidence is reviewed.

An explicitly designated source-of-truth fund workbook is a different operation from the normal matching import. For the Kotak Flexi Cap history, the approved replacement ends on 31 August 2026: retire only the precisely identified active older history with audit reversals, do not reconcile its economics against the source, and exclude later workbook transactions. Exact cancelled-installment pairs are non-financial, not purchases.

**Why:** The user chose the August cutoff after learning the workbook includes a September purchase, and wanted the older entries removed from working history so they cannot conflict later. Immutable audit evidence preserves accountability without leaving duplicate active cash flows.

**How to apply:** Require reviewed owner, book, ISIN, folio, current units and complete historical lineage; block ambiguous links and any later active transaction rather than silently retiring it. Recheck the source and ledger under the same transaction locks before saving, and leave the holding quantity unchanged.
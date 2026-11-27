---
name: Direct Equity April opening source
description: User-approved current-position backtracking for dated Direct Stocks and the April opening.
---

Start dated Direct Stocks quantities from effective current holdings and reverse actual share movements after the selected close: subtract later purchases and add back later sales. Missing purchases before the selected date, or an inception ledger that does not sum to current shares, must not block this reconstruction. Prefer this method for the April opening rather than requesting a dedicated April Excel position upload.

**Why:** The user chose current positions plus contract-note history instead of a separate opening file, and on 2026-10-01 explicitly corrected the implementation for requiring lifetime purchase reconciliation. Only movements between the selected position and the current anchor are relevant.

**How to apply:** Use exact owner, book/account and security identity, effective correction/reversal chains, and both applied and history-only actual transactions. Synthetic aggregate purchase summaries are not transactions to reverse. Missing current rows do not prove zero or a full exit. Preserve identity conflicts, impossible reverse balances and corporate-action price gaps; disclose that unrecorded interval movements can affect the result. Distinguish the opening before 1 April trades from that day's closing position. Do not change balances or weaken since-inception XIRR evidence requirements.

For other dated Direct Equity bridges, use an accepted stock-by-stock position baseline and only the actual share movements between that baseline and the requested date. Work forward from an earlier baseline or backward from a later accepted anchor; do not reopen unrelated inception history.

**Why:** The user repeated that an already established baseline should be rolled through subsequent transactions and repriced at the requested date, rather than requiring a broad historical reconstruction whenever the bridge is read.

**How to apply:** Preserve baseline date, ownership, security identity and units. Apply buys, sales and corporate actions in the interval, then attach eligible dated prices. An aggregate portfolio total alone is not a quantity baseline. Report specific unresolved interval movements or prices; never treat an incomplete subtotal as the accepted full baseline.
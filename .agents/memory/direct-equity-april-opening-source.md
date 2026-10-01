---
name: Direct Equity April opening source
description: User-approved current-position backtracking for dated Direct Stocks and the April opening.
---

Start dated Direct Stocks quantities from effective current holdings and reverse actual share movements after the selected close: subtract later purchases and add back later sales. Missing purchases before the selected date, or an inception ledger that does not sum to current shares, must not block this reconstruction. Prefer this method for the April opening rather than requesting a dedicated April Excel position upload.

**Why:** The user chose current positions plus contract-note history instead of a separate opening file, and on 2026-10-01 explicitly corrected the implementation for requiring lifetime purchase reconciliation. Only movements between the selected position and the current anchor are relevant.

**How to apply:** Use exact owner, book/account and security identity, effective correction/reversal chains, and both applied and history-only actual transactions. Synthetic aggregate purchase summaries are not transactions to reverse. Missing current rows do not prove zero or a full exit. Preserve identity conflicts, impossible reverse balances and corporate-action price gaps; disclose that unrecorded interval movements can affect the result. Distinguish the opening before 1 April trades from that day's closing position. Do not change balances or weaken since-inception XIRR evidence requirements.
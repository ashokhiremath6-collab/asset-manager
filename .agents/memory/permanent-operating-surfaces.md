---
name: Permanent operating surfaces
description: Product rule for recurring evidence entry versus reconciliation.
---

Recurring operational inputs must live on their permanent asset-class pages. Bank balances and statement reviews belong on Bank & Cash; monthly PMS statement uploads belong directly on the PMS portfolios page; Direct Stocks contract notes and holding checkpoints belong on Direct Stocks.

Protected baseline evidence is immutable. Direct Equity and PMS snapshots used as evidence cannot be destructively deleted, and a bank account with balance or statement evidence cannot be removed.

Direct Stocks does not require periodic reconciliation filings. Carry the last explicit baseline value forward for unchanged positions; contract notes are the only routine input, and occasional holdings checkpoints verify exceptions.

**Why:** The user rejected duplicate bridge-only forms and routes. Weekly bank updates, monthly PMS uploads, and prospective Direct Stocks evidence are ongoing operations, not one-time reconciliation setup. Direct Stocks should not collapse to only recent transaction values merely because no new checkpoint was filed. Deleting opening evidence would invalidate already-reconciled results.

**How to apply:** Reconciliation should be read-only, read dated evidence, explain missing, stale, or discrepant coverage, and link to the relevant permanent page. For Direct Stocks, preserve unchanged baseline values without a freshness cutoff; require exact evidence only when contract-note activity changes a position or a checkpoint disagrees. Do not create parallel entry dialogs inside Reconciliation when the asset page already owns the workflow. Corrections must supersede or reverse evidence without deleting the original.
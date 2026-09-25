---
name: DBS deterministic statement parsing
description: Trust-boundary rules for supported DBS Consolidated Investment Statement layouts.
---

Supported DBS statement layouts must be parsed locally from positioned PDF text before any AI extraction. Once the layout is recognized, incomplete parsing is a no-staging error and must never fall back to AI.

**Why:** The PDFs are readable, but model structuring caused multi-minute timeouts. More importantly, a second extraction must not be allowed to mask a missing holding, transaction, subtotal, balance, or physical cash/security leg.

**How to apply:** Account for every eligible positioned row, match parsed reporting-currency coverage to printed classification subtotals, reproduce printed cash balances, preserve separate physical legs and sold-to-zero classifications, and reject layout drift or ambiguous fund types. Use AI only for genuinely unrecognized layouts. Never commit a private statement as a fixture; use sanitized positioned-page regressions.

For generated PDF fixtures, leave roughly 20 points of vertical separation between logical text rows. **Why:** PDF text extraction can merge closely spaced rows into one tab-delimited line even when the positioned-row extractor separates them, causing a direct parser test to pass while the upload route rejects the same PDF. **How to apply:** Exercise both the positioned parser and the actual PDF upload path when adding a supported-layout regression.
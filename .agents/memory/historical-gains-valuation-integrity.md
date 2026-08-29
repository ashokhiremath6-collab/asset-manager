---
name: Historical gains valuation integrity
description: Accuracy rules for historical gain statements where position and market-data evidence is incomplete.
---

Historical valuation must use a durable stored market identifier: a stock ticker, or a mutual-fund scheme code / exact ISIN mapping. Do not name-match external securities or schemes to fill a missing identifier. An exact-date snapshot with no in-scope holdings is an authoritative zero balance; an older snapshot is usable only for a short, trade-free gap, otherwise it is unavailable.

**Why:** A plausible fuzzy match can silently value the wrong asset, while stale position quantities after a buy, sale, or full exit can materially misstate gain. Treating a full exit as missing also makes an otherwise complete statement unusable. All are worse than clearly showing partial coverage.

**How to apply:** When extending historical statements, preserve separate partial/unavailable evidence and only calculate complete unrealised or total-period gains when both boundary values are defensible. If some rows are measurable, show their covered subtotals explicitly as partial while keeping authoritative aggregate fields null. Do not hide independent source-ledger totals merely because valuation coverage is incomplete. Distinguish net balance change from gain net of contributions/withdrawals. Show mutable values without valuation dates only as “Current value (undated),” never as a selected period’s Closing value.
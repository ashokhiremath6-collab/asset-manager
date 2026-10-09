---
name: Production export budgets
description: Read-only SQL output limits when replaying large saved financial histories.
---

Paginate large production ledger exports; do not aggregate an entire ledger into one JSON-valued CSV row.

**Why:** The production SQL callback truncates output around 1 MiB. An oversized single CSV row can be replaced entirely by a truncation marker, leaving no parseable records. The durable execution runtime also has per-entry and combined byte budgets, so a batch of otherwise valid exports can exceed its recording limit.

**How to apply:** Project only the fields used by the audited calculations, retain required financial evidence, paginate with stable ordering, and split callback batches. Check row counts and successful parsing before calculating. Keep private replay inputs temporary and remove them afterward.

Do not export complete transaction objects containing embedded statement evidence when replaying a narrow calculation.

**Why:** Repeated embedded evidence can exceed the execution notebook's 32 MiB memory limit and reset its retained state, even when only a modest number of transactions is selected.

**How to apply:** Select the required financial, identity, correction-chain and settlement-link fields explicitly. Fetch individual source-evidence records separately only when a specific blocker requires them.
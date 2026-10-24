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

The callback budget counts the escaped SQL result and the subsequent JSON file write together, not just the final file size.

**Why:** Concurrent exports that individually fit can exceed the combined execution budget before any file write completes.

**How to apply:** Strip null fields where absence has the same meaning, keep pages small, and serialize a few bounded pages per execution. Offline replays must preserve production ordering, especially latest-version-first approval receipts; an older receipt can produce a misleading financial discrepancy.

Treat an offline replay as provisional until the extract includes the evidence used by production's linkage rules.

**Why:** Omitting applied contract-note review receipts made otherwise linked fills appear as separate unresolved histories. Stripping source hashes or linked-event evidence can likewise change financial deduplication without changing transaction amounts.

**How to apply:** Export the applied-note status and reviewed position-link evidence, correction/reversal lineage, source hashes and event links required by the active projection. Check missing extract fields before describing replay discrepancies as production bugs. Independent XIRR arithmetic validates the supplied flows, not their completeness or the user's currently rendered screen.
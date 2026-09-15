---
name: Direct stock entry removal
description: Why fresh-entry deletion needs owner markers, archived history, and coordinated cache refreshes.
---

Direct Stocks deletion is a fresh-entry operation, not a sale. Retain original evidence and exclude archived linked transactions from working history; a replacement must get a new holding identity.

**Why:** A fabricated sale would create false proceeds and realized gains. Reusing a deleted holding identity would reapply its old corrections or attach its archived history to the replacement.

Preserve a zero-value owner marker when removing the last row for an owner from a snapshot. Hide the marker only after newest-per-owner selection.

**Why:** Simply dropping that row before selection makes an older snapshot appear to be the owner's newest available position and silently restores the deleted holding.

Refresh source holdings before recomputing consolidated queries after a mutation; do not read the old cache while its refetch is in flight.

**Why:** Parallel invalidation can finish the consolidated query using stale source rows, leaving a successfully deleted position visible until another refresh.

**How to apply:** Keep these properties intact when changing deletion, re-entry/import matching, snapshot selection, or consolidated-view caching. Removal is scoped to a selected record and must not remove another owner's same-security holding.
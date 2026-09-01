---
name: Dashboard projections
description: Durable storage and valuation rules for dashboard activity feeds and net-worth bridges.
---

Dashboard activity feeds and net-worth bridges must be computed on demand from existing audit ledgers, snapshots, valuations, and cash-flow evidence. Do not add derived feed-history tables, bridge-history tables, or duplicate daily rollups merely to render these views.

**Why:** Source evidence already persists for portfolio correctness and auditability. Persisting projections would accumulate redundant data and create reconciliation drift.

**How to apply:** Keep rolling-window behavior in queries and presentation, not retention. The regular scoped dashboard is authoritative: if it includes an asset/value, historical and reconciliation views must include it too. Reconstruct holdings at the selected date, then apply the last market price/NAV/FX on or before that date. Ledger writes mutate their target snapshots, so reconstruct a past date by undoing later effects on each holding's originating snapshot—not by replaying already-applied transactions forward. Resolve owner ambiguity against the complete shared-account population before entity filtering. A future full sale may require restoring the absent position, but its carry basis must enter the source equation exactly once. Where dated reconstruction is incomplete, carry the app's accepted value and label its provenance; evidence quality affects explanation, never inclusion, and must never turn a visible value into zero. Keep each native currency separate; current FX must not leak backward into a historical foreign-currency valuation.
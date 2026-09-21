---
name: Dashboard projections
description: Durable storage and valuation rules for dashboard activity feeds and net-worth bridges.
---

Dashboard activity feeds and net-worth bridges must be computed on demand from existing audit ledgers, snapshots, valuations, and cash-flow evidence. Do not add derived feed-history tables, bridge-history tables, or duplicate daily rollups merely to render these views.

**Why:** Source evidence already persists for portfolio correctness and auditability. Persisting projections would accumulate redundant data and create reconciliation drift.

**How to apply:** Keep rolling-window behavior in queries and presentation, not retention. Require exact valuation boundaries where an older statement would pull pre-period flows into the bridge; mark unavailable rather than relabeling. Keep each native currency separate and render unavailable values as unknown, never zero.

Develop the dashboard change bridge one asset class at a time. The target is a table with Start date value, End date value, and Change: net worth at the top, each asset class beneath, and a total change matching the net-worth change.

**Why:** The user rejected another all-at-once bridge after a previous attempt failed and confirmed the target layout in a reference workbook on 2026-09-21. The workbook is direction for eventual consolidation, not authorization to build every asset class at once.

**How to apply:** Continue the asset class currently under discussion (Direct Stocks when this direction was confirmed), prove its two-date values and movement, then expand separately. Internal transfers must offset between asset classes rather than inflate total net-worth change. Distinguish the earliest individual record from a complete opening cash baseline. A carried-forward balance is only last-known evidence, not proof of an unchanged balance on the selected date.

Validate bank-statement transaction completeness and each running balance before using extracted period totals.

**Why:** First-page and continuation-page table positions differ; a fixed page cutoff can silently omit transactions while still finding the opening and closing balances.

**How to apply:** Check contiguous transaction numbers where supplied, distinguish debit and credit columns by layout, calculate in exact decimal units, and reconcile every running balance plus the statement summary. Statement generation dates do not replace transaction dates or establish an earlier opening boundary.
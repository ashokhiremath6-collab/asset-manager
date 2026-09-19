---
name: Dashboard projections
description: Durable storage and valuation rules for dashboard activity feeds and net-worth bridges.
---

Dashboard activity feeds and net-worth bridges must be computed on demand from existing audit ledgers, snapshots, valuations, and cash-flow evidence. Do not add derived feed-history tables, bridge-history tables, or duplicate daily rollups merely to render these views.

**Why:** Source evidence already persists for portfolio correctness and auditability. Persisting projections would accumulate redundant data and create reconciliation drift.

**How to apply:** Keep rolling-window behavior in queries and presentation, not retention. Require exact valuation boundaries where an older statement would pull pre-period flows into the bridge; mark unavailable rather than relabeling. Keep each native currency separate and render unavailable values as unknown, never zero.

Develop the dashboard change bridge one asset class at a time, starting with a demonstrated two-date cash comparison and its available history.

**Why:** The user explicitly rejected another all-at-once bridge after a previous attempt failed. Establishing evidence coverage is required before expanding the calculation.

**How to apply:** Prove cash first; do not proceed to mutual funds or stocks in the same step. Distinguish the earliest individual record from a complete opening cash baseline. A carried-forward balance is only last-known evidence, not proof of an unchanged balance on the selected date.

Validate bank-statement transaction completeness and each running balance before using extracted period totals.

**Why:** First-page and continuation-page table positions differ; a fixed page cutoff can silently omit transactions while still finding the opening and closing balances.

**How to apply:** Check contiguous transaction numbers where supplied, distinguish debit and credit columns by layout, calculate in exact decimal units, and reconcile every running balance plus the statement summary. Statement generation dates do not replace transaction dates or establish an earlier opening boundary.
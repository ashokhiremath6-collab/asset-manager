---
name: Dashboard projections
description: Durable storage and valuation rules for dashboard activity feeds and net-worth bridges.
---

Dashboard activity feeds and net-worth bridges must be computed on demand from existing audit ledgers, snapshots, valuations, and cash-flow evidence. Do not add derived feed-history tables, bridge-history tables, or duplicate daily rollups merely to render these views.

**Why:** Source evidence already persists for portfolio correctness and auditability. Persisting projections would accumulate redundant data and create reconciliation drift.

**How to apply:** Keep rolling-window behavior in queries and presentation, not retention. Require exact valuation boundaries where an older statement would pull pre-period flows into the bridge; mark unavailable rather than relabeling. Keep each native currency separate and render unavailable values as unknown, never zero.

Alternatives bridge rows use exact dated portfolio snapshots plus the native Alternatives cash-flow ledger. Acquisition cost, latest value, and reported XIRR cannot fill a missing opening or closing boundary; corrections and reversals must resolve before period movements are calculated.

**Why:** Alternatives can contain statement marks, manual valuations, migrated Fixed Income history, and corrected cash flows. Mixing current-only fields with dated evidence would manufacture gains or count transferred history twice.

**How to apply:** Resolve active cash-flow revision chains, preserve contribution/return/income/tax signs, enforce owner/currency/portfolio scope, and reject conflicting same-date snapshot totals. Replace any generic Alternatives report rows idempotently after entity filtering.

Develop the dashboard change bridge one asset class at a time. The target is a table with Start date value, End date value, and Change: net worth at the top, each asset class beneath, and a total change matching the net-worth change.

**Why:** The user rejected another all-at-once bridge after a previous attempt failed and confirmed the target layout in a reference workbook on 2026-09-21. The workbook is direction for eventual consolidation, not authorization to build every asset class at once.

**How to apply:** Continue the asset class currently under discussion (Direct Stocks when this direction was confirmed), prove its two-date values and movement, then expand separately. Internal transfers must offset between asset classes rather than inflate total net-worth change. Distinguish the earliest individual record from a complete opening cash baseline. A carried-forward balance is only last-known evidence, not proof of an unchanged balance on the selected date.

For the April 2026 opening only, the user explicitly approved using the following early-April wealth-register statement as the *working* first-day opening estimate despite the six-day gap. This is an assumption, not an exact historical mark.

**Why:** No complete statement exists at the prior month-end, and the user preferred an explicit approximate opening over blocking the bridge. The reported class totals reconcile at the statement date but do not prove the same values on the effective opening date.

**How to apply:** Retain the actual report date and a separate effective date; label the opening estimated. Never rewrite dated position evidence, invent missing cash movements, assume the source's coarse classes map to finer app classes, or use the estimate as proof of period performance. This exception does not extend to other periods or other stale reports.

Validate bank-statement transaction completeness and each running balance before using extracted period totals.

**Why:** First-page and continuation-page table positions differ; a fixed page cutoff can silently omit transactions while still finding the opening and closing balances.

**How to apply:** Check contiguous transaction numbers where supplied, distinguish debit and credit columns by layout, calculate in exact decimal units, and reconcile every running balance plus the statement summary. Statement generation dates do not replace transaction dates or establish an earlier opening boundary.
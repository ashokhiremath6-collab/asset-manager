---
name: Snapshot dates & stated IRR
description: Traps around snapshots.as_of_date text format and holding-level stated IRR sourcing
---

- `snapshots.as_of_date` is free text in formats like `04-Aug-2026` or `2026-06-30`. NEVER sort or compare it lexically — always use `parseSnapshotDateMs` (exists in both server/routes.ts and server/scorecard.ts). "Latest snapshot" = max asOfDate, createdAt tie-break.
- Per-fund displayed IRR = value-weighted mean of `equity_holdings.irr` (weight = currentValue), falling back to snapshot `rSI`. Same recipe on pms-list, alternatives-list, and scorecard — keep in lockstep.
- Statement values can be strings with annotations (`"260.10 *"`, `"24.93%"`); parse return columns with `parseLenientNumber` (server/excel-parser.ts), not `typeof === "number"` checks.
- `equity_holdings.raw_row_json` preserves every original Excel column — when the parser starts capturing a new column, old rows can be backfilled at read time from raw_row_json instead of forcing re-imports (done for IRR in /api/snapshots/:id/holdings).
- A live terminal price invalidates statement-as-of XIRR. Prefer quantity-reconciled active ledger flows; when unavailable, a holding row's valid dated acquisition value may serve as the opening flow. No usable date means unavailable.
- For acquisition-value calculations without a ledger, disclose the no-intervening-cash-flows assumption. Never describe inferred opening/terminal flows as audited ledger entries or complete transaction history.
- Holding-level XIRR must reconcile ledger units against the effective correction-overlaid holding, never the immutable imported row; confirmation and performance must use the same quantity.
- Short holding periods can annualize ordinary moves below -99% or far above 1,000%; XIRR solving must cover the representable `(-1, +∞)` domain. Same-date flows have no defined annualized return.

**Why:** lexical date compare silently picked the wrong "latest" snapshot; the register's "IRR %" column was dropped for months because of a strict numeric check. Fresh prices require a matching terminal valuation, while users still need row-level XIRR for dated acquisition lots before their full ledger is entered. A solver capped near -99%/1,000% silently produced dashes for valid recent holdings. Reconciling performance against raw imported units can suppress XIRR immediately after the same corrected units were successfully confirmed.

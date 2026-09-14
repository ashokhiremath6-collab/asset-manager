---
name: PMS re-import history aggregation
description: Why the scorecard's real-PMS bucket must union snapshots across same-name PMS portfolios instead of reading one portfolio's snapshots.
---

Importing a PMS/AIF statement (confirm-wealth-register, and each new statement upload) creates a BRAND-NEW PMS portfolio row — it does NOT append a snapshot to the existing fund's portfolio. So a single fund's dated snapshots get scattered across several duplicate portfolio rows over time.

**Rule:** Any code that needs a PMS fund's dated value-series (e.g. scorecard period returns) must GROUP all PMS portfolios by dedup key (name + entityId + currency) and UNION their snapshots, then dedupe to one point per asOfDate. Do not rely on a single portfolio's snapshots — you'll only ever see 1 point and period returns will never build.

**Newest-wins tie-break:** snapshots sort newest-first by asOfDate; break same-date ties by `createdAt` (snapshots.createdAt), because portfolio iteration order (createdAt asc) is not the import order you want. Without the createdAt tie-break, same-date collisions can resolve to an older import.

**Why:** re-imports scatter one mandate's history across portfolio rows, while same-named mandates in different currencies must remain separate. This grouping is the only way period returns build without cross-currency contamination.

**How to apply:** buildPmsBucket in server/scorecard.ts already does this. If you touch dashboard/scorecard PMS valuation, keep this grouping + tie-break consistent so both surfaces agree.

Historical XIRR reviews must retain evidence from statements issued after the chosen closing date.

**Why:** A later statement can disclose an earlier contribution missing from the ledger. Discarding that statement wholesale would falsely make the historical ledger appear complete.

**How to apply:** Select an exact supported terminal valuation, but scan all saved statement evidence for missing movements dated on or before that terminal. Exclude later money movements, not later documents.

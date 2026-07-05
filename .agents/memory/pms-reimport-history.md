---
name: PMS re-import history aggregation
description: Why the scorecard's real-PMS bucket must union snapshots across same-name PMS portfolios instead of reading one portfolio's snapshots.
---

Importing a PMS/AIF statement (confirm-wealth-register, and each new statement upload) creates a BRAND-NEW PMS portfolio row — it does NOT append a snapshot to the existing fund's portfolio. So a single fund's dated snapshots get scattered across several duplicate portfolio rows over time.

**Rule:** Any code that needs a PMS fund's dated value-series (e.g. scorecard period returns) must GROUP all PMS portfolios by dedup key (name + entityId) and UNION their snapshots, then dedupe to one point per asOfDate. Do not rely on a single portfolio's snapshots — you'll only ever see 1 point and period returns will never build.

**Newest-wins tie-break:** snapshots sort newest-first by asOfDate; break same-date ties by `createdAt` (snapshots.createdAt), because portfolio iteration order (createdAt asc) is not the import order you want. Without the createdAt tie-break, same-date collisions can resolve to an older import.

**Why:** matches the existing dashboard dedup (type+name+entityId, keep newest snapshot — see portfolio-dedup.md) and is the only way the "period returns build with history over time" promise actually holds.

**How to apply:** buildPmsBucket in server/scorecard.ts already does this. If you touch dashboard/scorecard PMS valuation, keep this grouping + tie-break consistent so both surfaces agree.

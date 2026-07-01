---
name: Wealth Register equity bucket imports
description: How the Wealth Register Excel exposes Promoter Investment / IIFL holdings, and the reusable equity line-holding bucket pattern.
---

# Wealth Register equity buckets (Promoter Investments, IIFL)

The app stores Promoter Investments and IIFL holdings in a single shared
`equityLineHoldings` table discriminated by a `bucket` column ("PROMOTER" | "IIFL").
Both are tenant-owned listed-share holdings (company, qty, cost, value, owner).

## Wealth Register data quirk
The Wealth Register Excel is typically exported **collapsed** — for the Promoter
Investment and IIFL subsections it contains only a single summary/group-total row,
not individual holdings. The parser must fall back to capturing that summary row
(flag it, e.g. `isSummary`) rather than returning "no holdings found".
**Why:** users will import a real export and see nothing if the parser only accepts
expanded detail rows. **How to apply:** when adding new WR subsections, always
support both the expanded detail-row path and the collapsed summary-row fallback.

## Route factory scope gotcha
The equity bucket routes are registered via a **module-level** factory
(`registerEquityBucketRoutes`). Helpers defined *inside* `registerRoutes`
(notably `getUserId`) are NOT in scope there — derive userId inline
(`(req.user as any)?.id`). Tenant helpers (`resolveActiveTenantId`,
`checkTenantRole`, `assertRecordBelongsToTenant`, `param`, `upload`) are
module-level and safe to call from the factory.

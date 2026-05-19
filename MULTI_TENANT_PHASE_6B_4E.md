# Multi-Tenant Phase 6B-4E — Cleanup: Portfolio, Summary & Classification Routes

## Summary

Phase 6B-4E eliminates the final 3 trivial `getVisibleUserIds` call sites in entity-enrichment
and portfolio-market lookups. In all three cases the parent record was already ownership-verified,
making the fix a one-line substitution. The `snapshots/:id/classification` route additionally
gains a full `resolveActiveTenantId` guard and a direct portfolio lookup in place of a
full-table scan.

**Routes changed:** 3  
**`getVisibleUserIds` call sites eliminated:** 3  
**Storage methods added:** 0  
**Helper functions modified:** 0

---

## 1. Routes Changed

### A. `GET /api/portfolios/:id` — entity name enrichment

| | Before | After |
|---|---|---|
| Auth | `resolveActiveTenantId` ✓ | Unchanged |
| Parent ownership | `assertRecordBelongsToTenant(p, tenantId)` ✓ | Unchanged |
| Entity fetch | `storage.getEntities(await getVisibleUserIds(req))` | `storage.getEntities(undefined, tenantId)` |
| `tenantId` in scope | Yes (from existing guard) | Yes |
| PAN leak risk | No (PAN stripped at entity endpoints) | n/a |
| Response shape preserved | Yes | — |

**Parent ownership already verified:** Yes — `assertRecordBelongsToTenant` runs before the entity lookup. `tenantId` was already in scope; the fix is a one-line substitution.

---

### B. `GET /api/portfolios/:id/summary` — entity breakdown enrichment

| | Before | After |
|---|---|---|
| Auth | `resolveActiveTenantId` ✓ | Unchanged |
| Parent ownership | `assertRecordBelongsToTenant(portfolio, tenantId)` ✓ | Unchanged |
| Entity fetch | `storage.getEntities(await getVisibleUserIds(req))` | `storage.getEntities(undefined, tenantId)` |
| `tenantId` in scope | Yes (from existing guard) | Yes |
| Response shape preserved | Yes | — |

**Parent ownership already verified:** Yes — same pattern as above. One-line substitution.

---

### C. `GET /api/snapshots/:id/classification` — portfolio market detection

| | Before | After |
|---|---|---|
| Auth | **None (completely unguarded)** | `resolveActiveTenantId` (401 if unauthenticated) |
| Parent ownership | Not verified | `assertRecordBelongsToTenant(portfolio, tenantId, res)` → 404 on cross-tenant |
| Portfolio fetch | `(await storage.getPortfolios(getVisibleUserIds(req))).find(p => p.id === ...)` — full table scan | `storage.getPortfolio(snapshot.portfolioId)` — direct lookup |
| `tenantId` in scope | No | Yes (from new guard) |
| Response shape preserved | Yes | — |
| Global data | `getCompanies()`, Yahoo Finance classification calls | ✓ remain global |

**Parent ownership:** Previously not verified at all. The route now:
1. Resolves `tenantId` via `resolveActiveTenantId`
2. Fetches the portfolio directly by ID (no full-table scan)
3. Calls `assertRecordBelongsToTenant(portfolio, tenantId, res)` — returns 404 if the snapshot belongs to another tenant's portfolio

This is a meaningful improvement: previously any authenticated user could call
`GET /api/snapshots/<any-id>/classification` and receive classification data for another
tenant's holdings.

---

## 2. Storage / Helper Changes

None. `storage.getEntities(undefined, tenantId)` and `storage.getPortfolio(id)` both pre-existed.

---

## 3. Security Checks

| Check | Status |
|---|---|
| `getVisibleUserIds` no longer used in the 3 cleanup routes | ✓ Confirmed |
| Entity enrichment uses only active tenant's entities | ✓ |
| `snapshots/:id/classification` requires authentication | ✓ (was completely unguarded) |
| Classification route verifies snapshot → portfolio → tenant ownership | ✓ |
| No tenant data enriched from another tenant's entities or portfolios | ✓ |
| Existing Default Workspace behavior still works | ✓ — null tenantId passthrough preserved |
| App starts cleanly | ✓ |

---

## 4. Remaining `getVisibleUserIds` Call Sites After Phase 6B-4E

Only **3 sites remain** — all in `GET /api/companies/bulk-metrics`. The function definition
at L320 is retained because bulk-metrics still needs it.

### Bulk-Metrics Cache — Analysis & Recommendation

**Route:** `GET /api/companies/bulk-metrics`  
**Lines:** ~1905, ~1928, ~1943

#### What the route does

`runBulkMetricsFetch(userIds)` uses the user IDs to determine *which company tickers to fetch*
from Yahoo Finance — it filters to companies held in the visible users' portfolios, then fetches
public market metrics (price, P/E, market cap, 52w high/low, etc.). The result is stored in two
caches:

1. **In-memory:** `bulkMetricsResultCache` — a single server-level variable, no tenant key
2. **DB:** `storage.setSystemCache(BULK_METRICS_DB_CACHE_KEY, ...)` — a single global row

#### Does it expose tenant-owned data?

Partially. The set of **company names and tickers** in the result is derived from portfolio
holdings — which are tenant-owned. However:

- The **values** returned (price, P/E, market cap) are fully public Yahoo Finance data
- Company names and tickers are not meaningfully sensitive (they're public market instruments)
- The cache is already **global** — any authenticated user who hits the endpoint after another
  tenant's refresh gets the other tenant's company set in the cached response

#### Cross-tenant leakage risk

Low for financial harm, but real for information disclosure: Tenant A could see which companies
Tenant B holds by reading the bulk-metrics response during a cache window populated by Tenant B's
fetch. This is a cache architecture problem.

#### Recommendation: Per-Tenant Cache Keys (separate task)

Fixing this properly requires:

1. Changing the cache key from a global string to `bulk_metrics_result_<tenantId>`
2. Changing `bulkMetricsResultCache` from a single object to a `Map<tenantId, { data, timestamp }>`
3. Fetching `tenantId` via `resolveActiveTenantId` at the route top
4. Passing `tenantId` to `runBulkMetricsFetch` instead of `userIds`, and scoping the portfolio
   lookup inside that function to `getPortfolios(undefined, tenantId)`

**This is not a one-line change** — it requires redesigning the cache layer. Deferring to
Phase 6B-4F or a dedicated cache-redesign task. In the meantime, the risk is accepted as
low-severity information disclosure of public market data.

---

## 5. Confirmations

- **RLS was not enabled.** ✓
- **`tenant_id` remains nullable.** ✓ No schema changes.
- **No UI changes were made.** ✓
- **No business data was deleted or modified.** ✓

---

## 6. Files Changed

| File | Change |
|---|---|
| `server/routes.ts` | 3 routes: 2 one-line entity substitutions; 1 route gained `resolveActiveTenantId` + direct portfolio lookup + `assertRecordBelongsToTenant` |
| `MULTI_TENANT_PHASE_6B_4E.md` | This file |

## 7. Phase 6B-4 Complete — Overall getVisibleUserIds Elimination Summary

| Phase | Sites eliminated | Key work |
|---|---|---|
| 6B-1 through 6B-3 | 34 | Portfolio, dashboard, snapshot, holdings, PI, PE, simulation routes |
| 6B-4A | 6 | AI insights routes + latent limit-param bug fix |
| 6B-4B | 6 | Sector-heatmap (+ overlay bug fix), insider-activity, earnings, correlation |
| 6B-4C | 5 | MF decision engine, bulk-refresh, run-checkpoint (was totally unguarded) |
| 6B-4D | 3 | CAS PDF PAN auto-try (PII scoping) |
| 6B-4E | 3 | Portfolio entity enrichment, summary, snapshot classification |
| **Total** | **57** | |

**Remaining:** 3 bulk-metrics sites — intentionally deferred pending cache redesign.

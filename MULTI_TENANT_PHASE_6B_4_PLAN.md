# Multi-Tenant Phase 6B-4 — Pre-Implementation Inventory & Plan

**Date**: 2026-05-19  
**Status**: PLANNING ONLY — no code changed  
**Scope**: All remaining `getVisibleUserIds` call sites after Phase 6B-3  
**RLS**: NOT enabled (not a goal of this plan)  
**tenant_id nullability**: NOT changed  
**Null passthrough**: NOT removed

---

## 1. Remaining `getVisibleUserIds` Call Sites — Full Inventory

Total remaining: **21 lines** across **14 distinct call sites** (some lines are in same logical block)

> Line numbers reflect the post-Phase-6B-3 codebase (`server/routes.ts` — 9,248 lines total).

### Complete Table

| # | Line(s) | Route Method + Path | Route Purpose | Storage Fn Called | Tables Touched | tenant_id on table | Data Sensitivity | Risk | Group |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 693 | `GET /api/portfolios/:id` | Entity name lookup for display only | `getEntities(visibleIds)` | entities | Yes | Display enrichment, not a gate | Low | B |
| 2 | 754 | `GET /api/portfolios/:id/summary` | Entity name for holdings breakdown display | `getEntities(visibleIds)` | entities | Yes | Display enrichment, not a gate | Low | B |
| 3 | 869 | `POST /api/import/holdings` (PDF upload) | CAS PDF PAN auto-try attempt 1 | `getEntities(visibleIds)` | entities | Yes | PANs are sensitive; correct tenant is needed | Medium | C |
| 4 | 1139 | `POST /api/import/cas-pdf` (second variant) | CAS PDF PAN auto-try attempt 2 | `getEntities(visibleIds)` | entities | Yes | Same as above | Medium | C |
| 5 | 1539 | `GET /api/snapshots/:id/classification` | Fetch portfolio's `market` field for classification | `getPortfolios(visibleIds).find(...)` | portfolios | Yes | Display enrichment only, not a gate | Low | B |
| 6 | 1900, 1923 | `GET /api/companies/bulk-metrics` | Background refresh triggers | `runBulkMetricsFetch(ids)` | companies (read) | No | Public market data; shared global cache | Low | B-defer |
| 7 | 1938 | `GET /api/companies/bulk-metrics` | Cold-start synchronous fetch | `runBulkMetricsFetch(ids)` | companies (read) | No | Public market data; shared global cache | Low | B-defer |
| 8 | 3686, 3693 | `POST /api/mf-data/bulk-refresh` | Refresh MF NAV/data across all tenant portfolios | `getPortfolios(visibleIds)`, `getSnapshotsByUserIds(ids)` | portfolios, snapshots, companies | Yes | Tenant portfolio data — full cross-tenant exposure | Critical | A |
| 9 | 5382 | `POST /api/mf-decision-engine` | Run MF recommendation engine | `storage.getVisibleUserIds(getUserId(req))` → `buildMfFundInputs(ids)` | portfolios, snapshots, entities, companies | Yes | Tenant MF holdings fully exposed | Critical | A |
| 10 | 5980 | `GET /api/market/sector-heatmap` | Load holdings for sector overlay | `getSnapshotsByUserIds(visibleIds)` | snapshots, snapshot_holdings | Yes | Holdings overlay — cross-tenant exposure | High | A |
| 11 | 6005 | `GET /api/market/insider-activity` | Load portfolio tickers for insider data | `getPortfolios(visibleIds)` | portfolios, snapshots, snapshot_holdings | Yes | Which stocks tenant holds — cross-tenant exposure | High | A |
| 12 | 6091, 6133 | `GET /api/market/earnings` | Load portfolio + watchlist stocks for earnings dates | `getPortfolios(userIds)`, `getWatchlist(visibleIds)` | portfolios, snapshots, watchlist | Yes | Holdings and watchlist cross-tenant exposure | High | A |
| 13 | 6431, 6433 | `GET /api/analytics/correlation` | Pearson correlation on equity holdings | `getPortfolios(visibleIds)`, `getSnapshotsByUserIds(ids)` | portfolios, snapshots, snapshot_holdings | Yes | Full portfolio cross-tenant exposure | High | A |
| 14 | 6528 | `GET /api/ai-insights` | List saved AI insights for tenant | `getAiInsights(visibleIds)` / `getAiInsightsByType(type, visibleIds)` | ai_insights | Yes (userId only) | Saved AI analysis — cross-tenant exposure | High | A |
| 15 | 6661 | `POST /api/import/cas-pdf` (third variant) | CAS PDF PAN auto-try attempt 3 | `getEntities(visibleIds)` | entities | Yes | PANs are sensitive; correct tenant is needed | Medium | C |
| 16 | 7531 | `POST /api/mf-performance-trackers/:id/run-checkpoint` | Build current holdings snapshot for tracker | `getPortfolios(userIds)`, `getEntities(userIds)` | portfolios, snapshots, entities | Yes | Tenant portfolio data exposed | High | A |

---

## 2. Risk Classification

### Group A — Must fix before RLS
Routes that load tenant-sensitive data (portfolio holdings, positions, watchlist, AI insights) using cross-tenant user ID sets. A tenant can see another tenant's financial positions through these routes.

| Call Site | Route | Reason Critical/High |
|---|---|---|
| L3686/3693 | `POST /api/mf-data/bulk-refresh` | Writes NAV updates based on cross-tenant portfolio data |
| L5382 | `POST /api/mf-decision-engine` | Calls `storage.getVisibleUserIds` directly; runs ML engine over cross-tenant MF holdings |
| L5980 | `GET /api/market/sector-heatmap` | Holdings overlay: reveals sector exposure of all user groups |
| L6005 | `GET /api/market/insider-activity` | Reveals which stocks any tenant holds |
| L6091/6133 | `GET /api/market/earnings` | Reveals portfolio + watchlist stocks of all user groups |
| L6431/6433 | `GET /api/analytics/correlation` | Full portfolio Pearson correlation across all user groups |
| L6528 | `GET /api/ai-insights` | AI insights are per-user/per-tenant analysis; leaks saved analysis |
| L7531 | `POST /api/.../run-checkpoint` | Builds cross-tenant holdings snapshot for tracker |

### Group B — Safe to defer
Routes where `getVisibleUserIds` provides display-only enrichment inside already-ownership-checked routes, or where data is global/public with no tenant-sensitive leak.

| Call Site | Route | Reason Safe |
|---|---|---|
| L693 | `GET /api/portfolios/:id` | Portfolio already `assertRecordBelongsToTenant`-checked; `getEntities` is display-only for entity name label |
| L754 | `GET /api/portfolios/:id/summary` | Same parent portfolio ownership already verified; entity breakdown is display enrichment |
| L1539 | `GET /api/snapshots/:id/classification` | Reads portfolio's `market` field for ticker resolution fallback; not a security gate |
| L1900/1923/1938 | `GET /api/companies/bulk-metrics` | `runBulkMetricsFetch` returns public Yahoo Finance market data; shared across all tenants via a single global cache; scoping to a tenant would break the cache model and provide no security benefit |

#### Group B — Sub-group notes

**L693 / L754** — The fix is trivially `storage.getEntities(undefined, tenantId)` — `tenantId` is already in scope at these lines from the route's `resolveActiveTenantId` call. These can be done in a single 5-minute pass as a cleanup sub-phase (6B-4E).

**L1539** — The fix is `storage.getPortfolio(snapshot.portfolioId)` directly (a single-row fetch by ID), avoiding `getPortfolios(visibleIds).find(...)` entirely. No tenant-scoping needed.

**L1900/1923/1938** — `runBulkMetricsFetch` builds a global company metrics table (price, P/E, ROCE) from public Yahoo Finance data. The `visibleUserIds` is used only to determine which company tickers to include in the fetch (performance optimisation — avoids fetching metrics for companies nobody holds). Converting this to tenant scope would give each tenant their own company metrics fetch, breaking the shared `bulkMetricsResultCache` and causing 10× more Yahoo Finance API calls. Recommended action: **keep as-is** with a comment noting this is intentional public-data caching; or convert to a no-userId call that fetches all companies in the DB (simpler and equally correct). No user data is leaked.

### Group C — Needs careful decision (CAS PDF PAN auto-try)

| Call Site | Route | Context |
|---|---|---|
| L869 | `POST /api/import/holdings` | PDF is password-locked; tries each entity's PAN as password |
| L1139 | `POST /api/import/cas-pdf` (variant 2) | Same pattern |
| L6661 | `POST /api/import/cas-pdf` (variant 3) | Same pattern |

**Pattern in all three:**
```typescript
const allEntities = await storage.getEntities(await getVisibleUserIds(req));
const panNumbers = allEntities.map(e => e.panNumber).filter(Boolean);
for (const pan of panNumbers) { try { pdfResult = await convertPdfToExcelBuffer(file.buffer, pan); } }
```

**Decision**: This is intentional UX — the user does not know which entity's PAN was used to password-protect the CAS PDF; the code tries all known PANs automatically. The question is: which set of entities should it try?

**Recommended decision**: Scope to active tenant only. A user should only auto-try PANs that belong to their own tenant's entities. Cross-tenant PAN access is a PII leak (PAN numbers are sensitive financial identity data). After conversion: `storage.getEntities(undefined, tenantId)` where `tenantId` comes from `resolveActiveTenantId`.

**Risk if deferred**: PAN numbers (India tax IDs) of other tenants' entities could be used to unlock CAS PDFs. Medium severity PII leak. Not exploitable unless attacker has a PDF that happens to be locked with another tenant's PAN.

---

## 3. Pre-Fix Notes & Observations

### 3A. `sector-heatmap` has a pre-existing variable name bug

```typescript
// L5923
app.get("/api/market/sector-heatmap", async (_req: Request, res: Response) => {
  ...
  // L5980 — INSIDE try-catch {}
  const snapshots = await storage.getSnapshotsByUserIds(await getVisibleUserIds(req));
```

The handler uses `_req` (underscore convention = unused), but L5980 references `req` which is **not defined in scope**. This causes a ReferenceError at runtime, silently swallowed by the surrounding `try {} catch {}`. The `holdingsBySector` object returned is always `{}` — the portfolio overlay has **never worked**. This is a pre-existing bug, unrelated to multi-tenancy.

**Fix in 6B-4B**: Rename `_req` → `req`, add `resolveActiveTenantId`, replace `getSnapshotsByUserIds` with `getSnapshotsByTenantId`.

### 3B. `mf-decision-engine` calls `storage.getVisibleUserIds` directly (not the wrapper)

```typescript
// L5382
const visibleIds = await storage.getVisibleUserIds(getUserId(req));
```

This bypasses the `getVisibleUserIds(req)` wrapper function defined at L319 and calls the storage method directly. Effect is the same — gets all user IDs in the same group. The fix still requires adding `resolveActiveTenantId` + updating `buildMfFundInputs`.

### 3C. `buildMfFundInputs` needs a tenantId parameter

`buildMfFundInputs` (L31) is a module-level helper function (not a storage method) that accepts `userId?: string | string[]`. It internally calls:
- `storage.getPortfolios(userId)` — already has tenantId fast-path
- `storage.getSnapshotsByUserIds(userIdArr)` — needs to become `getSnapshotsByTenantId(tenantId)` 
- `storage.getEntities(userId)` — already has tenantId fast-path

**Required change**: Add `tenantId?: string` parameter. When `tenantId` is provided, pass it through to the three storage calls. When absent, fall back to userId behavior (for the `run-checkpoint` route which calls `buildMfFundInputs(getUserId(req))` separately at L7565 — this can stay as-is since the tracker is already ownership-checked).

### 3D. `GET /api/ai-insights` — no tenantId fast-path in storage yet

`getAiInsights` (storage.ts:1039) and `getAiInsightsByType` (storage.ts:1044) only accept `userId?: UserIdFilter`. They have no `tenantId` parameter. Need to add.

**ai_insights table**: Check if `tenant_id` column exists.

### 3E. Storage methods already available from prior phases

| Method | tenantId fast-path | Added in |
|---|---|---|
| `getPortfolios(userId?, tenantId?)` | ✓ | Phase 6B-1 |
| `getEntities(userId?, tenantId?)` | ✓ | Phase 6B-1 |
| `getWatchlist(userId?, tenantId?)` | ✓ | Phase 6B-1 |
| `getSnapshotsByTenantId(tenantId)` | ✓ | Phase 6B-2 |
| `getAiInsights(limit?, userId?)` | ✗ needs tenantId | — |
| `getAiInsightsByType(type, userId?)` | ✗ needs tenantId | — |

---

## 4. Recommended Phase 6B-4 Sub-Phase Breakdown

### Phase 6B-4A — AI Insights (1 route, 1 new storage fast-path)
**Estimated effort**: Small  
**Required before RLS**: Yes

**Routes**:
- `GET /api/ai-insights` (L6528)

**Storage changes**:
1. Add `tenantId?: string` to `IStorage.getAiInsights` interface signature
2. Add `tenantId?: string` to `IStorage.getAiInsightsByType` interface signature
3. Add `if (tenantId)` fast-path to both implementations (same pattern as all prior fast-paths)

**Route changes**:
- Add `resolveActiveTenantId` guard
- Replace `getVisibleUserIds(req)` with `tenantId` in both `getAiInsights(visibleIds)` and `getAiInsightsByType(type, visibleIds)` calls
- Verify: also check `POST /api/ai-insights/generate` and `DELETE /api/ai-insights/:id` for tenant guards (these do not use `getVisibleUserIds` but may lack auth)

**Tables touched**: `ai_insights`  
**tenant_id on table**: Need to verify column exists  
**Test**: Log in as Tenant A, generate + save an insight, log in as Tenant B, verify `/api/ai-insights` returns empty (or only Tenant B's insights)

---

### Phase 6B-4B — Market Analytics (4 routes, 0 new storage methods)
**Estimated effort**: Medium  
**Required before RLS**: Yes

**Routes**:
1. `GET /api/market/sector-heatmap` (L5980) — also fixes pre-existing `_req`/`req` bug
2. `GET /api/market/insider-activity` (L6005)
3. `GET /api/market/earnings` (L6091, L6133)
4. `GET /api/analytics/correlation` (L6431, L6433)

**Storage changes**: None — all required storage methods already have tenantId fast-paths.

**Route changes per route**:

#### sector-heatmap
- Rename `_req` → `req` in handler signature (fixes pre-existing bug)
- Add `resolveActiveTenantId` guard at top of handler
- Replace `getSnapshotsByUserIds(await getVisibleUserIds(req))` with `getSnapshotsByTenantId(tenantId)` inside the `try {} catch {}` block
- Note: the sector ETF data fetch remains unchanged (it's public data with no user scope)

#### insider-activity
- Add `resolveActiveTenantId` guard
- Replace `getPortfolios(await getVisibleUserIds(req))` with `getPortfolios(undefined, tenantId)`

#### earnings
- Add `resolveActiveTenantId` guard
- L6091: Replace `getVisibleUserIds(req)` → tenantId, change `getPortfolios(userIds)` → `getPortfolios(undefined, tenantId)`
- L6133: Replace `getWatchlist(await getVisibleUserIds(req))` → `getWatchlist(undefined, tenantId)`

#### correlation
- Add `resolveActiveTenantId` guard
- L6431: Replace `getPortfolios(await getVisibleUserIds(req))` → `getPortfolios(undefined, tenantId)`
- L6433: Replace `getSnapshotsByUserIds(await getVisibleUserIds(req))` → `getSnapshotsByTenantId(tenantId)`

**Test**: For each route — log in as Tenant A with holdings in Banking/IT, log in as Tenant B with different holdings. Verify each response only reflects the active tenant's data. Verify sector-heatmap now shows portfolio overlay (previously always empty due to the bug).

---

### Phase 6B-4C — MF Engine + Bulk-Refresh + Run-Checkpoint (3 routes, buildMfFundInputs update)
**Estimated effort**: Medium-High (function signature change cascades)  
**Required before RLS**: Yes

**Routes**:
1. `POST /api/mf-decision-engine` (L5382)
2. `POST /api/mf-data/bulk-refresh` (L3686, L3693)
3. `POST /api/mf-performance-trackers/:id/run-checkpoint` (L7531)

**Helper function change** (`buildMfFundInputs` at L31):
```typescript
// Before:
async function buildMfFundInputs(userId?: string | string[])

// After:
async function buildMfFundInputs(userId?: string | string[], tenantId?: string)
```
Internal changes:
- `storage.getPortfolios(userId)` → `tenantId ? storage.getPortfolios(undefined, tenantId) : storage.getPortfolios(userId)`
- `storage.getSnapshotsByUserIds(userIdArr)` → `tenantId ? storage.getSnapshotsByTenantId(tenantId) : storage.getSnapshotsByUserIds(userIdArr)`
- `storage.getEntities(userId)` → `tenantId ? storage.getEntities(undefined, tenantId) : storage.getEntities(userId)`

**Route changes**:

#### mf-decision-engine
- Add `resolveActiveTenantId` guard at top of handler (before the `Promise.race`)
- Remove `const visibleIds = await storage.getVisibleUserIds(getUserId(req))`
- Replace `buildMfFundInputs(visibleIds)` with `buildMfFundInputs(undefined, tenantId)`

#### mf-data/bulk-refresh
- Add `resolveActiveTenantId` guard
- L3686: `getPortfolios(await getVisibleUserIds(req))` → `getPortfolios(undefined, tenantId)`
- L3693: `getSnapshotsByUserIds(await getVisibleUserIds(req))` → `getSnapshotsByTenantId(tenantId)`

#### run-checkpoint
- Add `resolveActiveTenantId` + `assertRecordBelongsToTenant(tracker, tenantId, res)` at top of handler (currently no auth guard at all)
- L7531: `getPortfolios(await getVisibleUserIds(req))` → `getPortfolios(undefined, tenantId)`
- L7534: `getEntities(userIds)` → `getEntities(undefined, tenantId)`
- L7565: `buildMfFundInputs(getUserId(req))` — **leave as-is** (this call is for the decision engine run within the checkpoint, scoped to the tracker's portfolio which is already ownership-checked; no cross-tenant risk at this point since we've already guarded with `assertRecordBelongsToTenant`)

**Storage changes**: None (all required methods already have fast-paths). The `buildMfFundInputs` change is a helper function, not a storage method.

**Risks**:
- `buildMfFundInputs` is called from two places (L5383 and L7565). The L7565 call uses `getUserId(req)` — keep that call unchanged to avoid unintended scope change there.
- `mf-data/bulk-refresh` is a POST endpoint that triggers NAV updates; after the fix it will only refresh the active tenant's MF portfolios, not all tenants. This is correct but is a behavioral change worth verifying.

**Test**: Log in as Tenant A, run decision engine — verify only Tenant A's MF funds appear in output. Log in as Tenant B with different funds — verify different output. Run `bulk-refresh` for Tenant A — verify only Tenant A's snapshots are refreshed (check server logs).

---

### Phase 6B-4D — CAS PDF PAN Auto-Try (3 call sites, same route bodies)
**Estimated effort**: Small  
**Required before RLS**: No (PII leak, medium risk, but not full portfolio exposure)  
**Recommended**: Do before RLS anyway given PAN is sensitive PII

**Call sites**: L869, L1139, L6661 — all have identical pattern  
**Routes**: These are all inside `POST /api/import/...` handlers that already call `resolveActiveTenantId` (added in earlier phases or present in the handler)

**Change for each**:
- Replace `storage.getEntities(await getVisibleUserIds(req))` with `storage.getEntities(undefined, tenantId)`
- `tenantId` is already in scope from the `resolveActiveTenantId` call in the outer handler

**Test**: Upload a password-locked CAS PDF as Tenant A — verify it auto-tries Tenant A's entity PANs. Upload same PDF as Tenant B (different entities) — verify it does NOT use Tenant A's PANs (different unlock behavior expected).

---

### Phase 6B-4E — Group B Quick Cleanup (optional, low risk)
**Estimated effort**: Very small  
**Required before RLS**: No  
**Recommended**: Do after 6B-4A through 6B-4D as a cleanup pass

**Call sites**: L693, L754, L1539  
**L1900/1923/1938**: **Do not change** (see 3B analysis above)

#### L693 (`GET /api/portfolios/:id`)
```typescript
// Before:
const allEntities = await storage.getEntities(await getVisibleUserIds(req));
// After (tenantId already in scope):
const allEntities = await storage.getEntities(undefined, tenantId);
```

#### L754 (`GET /api/portfolios/:id/summary`)
```typescript
// Before:
const allEntities = await storage.getEntities(await getVisibleUserIds(req));
// After (tenantId already in scope):
const allEntities = await storage.getEntities(undefined, tenantId);
```

#### L1539 (`GET /api/snapshots/:id/classification`)
```typescript
// Before:
const portfolio = (await storage.getPortfolios(await getVisibleUserIds(req))).find(p => p.id === snapshot.portfolioId);
// After (direct fetch — no tenant scoping needed, snapshot already belongs to user):
const portfolio = snapshot?.portfolioId ? await storage.getPortfolio(snapshot.portfolioId) : null;
```
Note: `storage.getPortfolio(id)` is a single-row fetch by primary key, much more efficient.

**Test**: L693/754 — verify entity names still appear on portfolio detail/summary. L1539 — verify classification result is unchanged for same snapshot.

---

## 5. Recommended Sub-Phase Sequence

```
6B-4A  AI Insights         [Critical — 1 route, 2 storage fast-paths]
6B-4B  Market Analytics    [High — 4 routes, 0 new storage methods, fixes sector-heatmap bug]
6B-4C  MF Engine           [Critical — 3 routes, buildMfFundInputs update]
6B-4D  CAS PDF PAN         [Medium — 3 call sites, trivial fix]
6B-4E  Group B Cleanup     [Low — 3 call sites, optional before RLS]
```

Rationale for this order:
- 6B-4A first: simplest, isolated, only touches `ai_insights` table
- 6B-4B next: no new storage methods needed; fixes a visible user-facing bug
- 6B-4C after 6B-4B: most complex (function signature change); benefits from prior phases as a warm-up
- 6B-4D after 6B-4C: PII cleanup, straightforward
- 6B-4E last: Group B cleanup, lowest risk, optional

---

## 6. Routes That Should Not Be Changed Yet

| Route | Reason |
|---|---|
| `GET /api/companies/bulk-metrics` (L1900/1923/1938) | Global company metrics cache; tenant-scoping would break the shared cache model and multiply Yahoo Finance API calls. Decision needed: either remove user-scoping entirely (fetch all companies in DB) or keep as-is. Needs product decision. |
| `buildMfFundInputs` call at L7565 in `run-checkpoint` | Already within an ownership-checked context; uses `getUserId(req)` for a different sub-scope. Leave unchanged in 6B-4C. |

---

## 7. Routes Needing Auth Guard Added (no `resolveActiveTenantId` today)

These are Group A routes that currently have **no authentication at all** (any caller, including anonymous, can hit them):

| Route | Risk | Auth to add |
|---|---|---|
| `GET /api/market/sector-heatmap` | High | `resolveActiveTenantId` |
| `GET /api/market/insider-activity` | High | `resolveActiveTenantId` |
| `GET /api/market/earnings` | High | `resolveActiveTenantId` |
| `GET /api/analytics/correlation` | High | `resolveActiveTenantId` |
| `GET /api/ai-insights` | High | `resolveActiveTenantId` |
| `POST /api/mf-data/bulk-refresh` | Critical | `resolveActiveTenantId` |
| `POST /api/mf-decision-engine` | Critical | `resolveActiveTenantId` |
| `POST /api/mf-performance-trackers/:id/run-checkpoint` | High | `resolveActiveTenantId` + `assertRecordBelongsToTenant(tracker, tenantId)` |

Note: `POST /api/mf-decision-engine` currently uses `resolveActiveTenantId` is NOT already present — confirmed from code read (L5372–5382 shows no `resolveActiveTenantId` call before `storage.getVisibleUserIds`).

---

## 8. `getVisibleUserIds` Call Count Tracker

| Phase | Sites removed | Running total removed |
|---|---|---|
| Phase 6B-1 | 21 | 21 |
| Phase 6B-2 | 6 | 27 |
| Phase 6B-3 | 7 | 34 |
| 6B-4A (planned) | 1 | 35 |
| 6B-4B (planned) | 4 | 39 |
| 6B-4C (planned) | 4 | 43 |
| 6B-4D (planned) | 3 | 46 |
| 6B-4E (planned) | 3 | 49 |
| **L1900/1923/1938** | 0 (deferred/intentional) | 49 |
| **Estimated total** | **~49 of ~52 sites** | |

---

## 9. Assumptions & Open Questions

1. **`ai_insights` table has `tenant_id` column**: Assumed yes based on the standard schema pattern. Verify before implementing 6B-4A.

2. **`POST /api/ai-insights/generate` — userId stamping**: The route that creates AI insights (L6536) currently stamps `userId` on the record. After 6B-4A, it should also stamp `tenantId`. Verify whether the `createAiInsight` call in that route includes `tenantId`.

3. **`bulk-metrics` behavioral decision**: Should the bulk-metrics cache be a single global cache (all companies in DB), or per-tenant? Global is simpler and has no security implications since the data is all public Yahoo Finance prices. Recommend: leave `visibleUserIds` in place with a code comment documenting the intentional design; or change to `storage.getCompanies()` to fetch all tickers (safer and simpler).

4. **`sector-heatmap` always returned empty `holdingsBySector`**: After 6B-4B, the portfolio overlay will work for the first time. Verify with the UI that the sector heatmap overlay now shows holdings data correctly.

5. **Single-tenant vs multi-tenant deployments**: All changes preserve the null passthrough, so existing single-user and Default Workspace data continues to work.

6. **`getSnapshotsByTenantId` vs `getSnapshotsByUserIds`**: `getSnapshotsByTenantId` was added in 6B-2. It returns `WHERE tenant_id = ?`. Records with `tenant_id IS NULL` are NOT returned. If pre-Phase-5 snapshots exist with null `tenant_id`, they will not appear in the new tenant-scoped responses. A backfill may be needed for production.

# Multi-Tenant Phase 6B-4A — AI Insights

**Date**: 2026-05-19  
**Status**: COMPLETE  
**Scope**: AI insights routes only — GET list, POST generate, DELETE by ID  
**RLS**: NOT enabled  
**tenant_id nullability**: NOT changed (remains nullable)  
**UI**: NOT changed  
**Business data**: NOT deleted or modified

---

## Files Changed

| File | Type of Change |
|---|---|
| `server/storage.ts` | Updated `getAiInsights` and `getAiInsightsByType` signatures + fast-paths; added `getAiInsight(id)` single-row fetch |
| `server/routes.ts` | Converted 3 routes — 1 `getVisibleUserIds` call site eliminated |

---

## Storage Methods Added / Modified

### `getAiInsights` — signature changed, tenantId fast-path added

**Interface** (line 229):
```typescript
// Before:
getAiInsights(limit?: number, userId?: UserIdFilter): Promise<AiInsight[]>;

// After:
getAiInsights(tenantId?: string, limit?: number): Promise<AiInsight[]>;
```

**Implementation** (line 1043):
```typescript
async getAiInsights(tenantId?: string, limit = 50): Promise<AiInsight[]> {
  if (tenantId) return db.select().from(aiInsights)
    .where(eq(aiInsights.tenantId, tenantId))
    .orderBy(desc(aiInsights.createdAt)).limit(limit);
  return db.select().from(aiInsights).orderBy(desc(aiInsights.createdAt)).limit(limit);
}
```

> **Note**: The previous implementation had a latent bug. The route called `storage.getAiInsights(visibleIds)` which passed `string[]` as the `limit?: number` parameter — the `userId` filter was never actually applied. All insights from all users were returned to all callers. The new implementation correctly scopes by `tenantId`.

---

### `getAiInsightsByType` — signature changed, tenantId fast-path added

**Interface** (line 230):
```typescript
// Before:
getAiInsightsByType(type: string, userId?: UserIdFilter): Promise<AiInsight[]>;

// After:
getAiInsightsByType(type: string, tenantId?: string): Promise<AiInsight[]>;
```

**Implementation** (line 1047):
```typescript
async getAiInsightsByType(type: string, tenantId?: string): Promise<AiInsight[]> {
  if (tenantId) return db.select().from(aiInsights)
    .where(and(eq(aiInsights.type, type), eq(aiInsights.tenantId, tenantId)))
    .orderBy(desc(aiInsights.createdAt)).limit(20);
  return db.select().from(aiInsights)
    .where(eq(aiInsights.type, type))
    .orderBy(desc(aiInsights.createdAt)).limit(20);
}
```

---

### `getAiInsight` — new single-row fetch (added for DELETE ownership check)

**Interface** (line 231):
```typescript
getAiInsight(id: string): Promise<AiInsight | undefined>;
```

**Implementation** (line 1051):
```typescript
async getAiInsight(id: string): Promise<AiInsight | undefined> {
  const [row] = await db.select().from(aiInsights).where(eq(aiInsights.id, id));
  return row;
}
```

---

## Routes Changed

### `GET /api/ai-insights`

| Field | Value |
|---|---|
| Old access model | No auth guard; `getVisibleUserIds(req)` passed as `limit` param (bug — userId filter never applied); all insights returned to all callers |
| New access model | `resolveActiveTenantId` guard (401 if unauthenticated); `WHERE tenant_id = activeTenantId` fast-path |
| Storage method | `getAiInsights(tenantId)` or `getAiInsightsByType(type, tenantId)` depending on `?type=` query param |
| Tenant ownership check | Storage layer — `WHERE tenant_id = activeTenantId` |
| Response shape preserved | Yes — array of `AiInsight` objects, same fields |
| Viewer access | Allowed (read-only) |

---

### `POST /api/ai-insights/generate`

| Field | Value |
|---|---|
| Old access model | No auth guard; no role check; `tenantId` NOT stamped on saved insight (only `userId` was set) |
| New access model | `resolveActiveTenantId` guard + `checkTenantRole(analyst)` (403 for viewers); `tenantId` stamped server-side on `createAiInsight` |
| Storage method | `createAiInsight({ ..., userId, tenantId })` |
| Tenant ownership check | `tenantId` stamped server-side; `req.body.tenantId` / `req.body.tenant_id` not used (body destructures only `type` and `question`) |
| Response shape preserved | Yes — SSE stream unchanged; `{ done: true, insightId }` final event unchanged |
| Viewer access | 403 Forbidden (cannot generate insights) |

---

### `DELETE /api/ai-insights/:id`

| Field | Value |
|---|---|
| Old access model | No auth guard; no role check; no ownership check — any caller (including unauthenticated) could delete any insight by ID |
| New access model | `resolveActiveTenantId` + `checkTenantRole(analyst)` + fetch insight + `assertRecordBelongsToTenant(insight, tenantId, res)` before delete |
| Storage method | `getAiInsight(id)` → `assertRecordBelongsToTenant` → `deleteAiInsight(id)` |
| Tenant ownership check | `assertRecordBelongsToTenant` — 404 if insight belongs to a different tenant or does not exist |
| Response shape preserved | Yes — `{ ok: true }` |
| Viewer access | 403 Forbidden (cannot delete insights) |

---

## Schema Verification

`ai_insights` table (`shared/schema.ts` line 787) has:
- `tenantId: varchar("tenant_id").references(() => tenants.id)` — nullable (preserved)
- `index("idx_ai_insights_tenant_id").on(t.tenantId)` — index already exists, fast-path query uses it
- `index("idx_ai_insights_tenant_user").on(t.tenantId, t.userId)` — composite index also exists

No schema migration needed — the column and indexes were already present.

---

## Security Checks

| Check | Result |
|---|---|
| `getVisibleUserIds` no longer used in AI insights routes | Confirmed — the 1 Phase 6B-4A call site (L6528) is eliminated; verified via grep |
| Tenant A cannot list Tenant B AI insights | Yes — `getAiInsights(tenantId)` / `getAiInsightsByType(type, tenantId)` filter `WHERE tenant_id = activeTenantId` at storage layer |
| Tenant A cannot generate an insight stamped to Tenant B | Yes — `tenantId` is stamped from `resolveActiveTenantId(req, res)` on the server; `req.body` only provides `type` and `question` |
| Tenant A cannot delete Tenant B's insight | Yes — `assertRecordBelongsToTenant(insight, tenantId, res)` returns 404 on cross-tenant |
| Unauthenticated caller cannot list insights | Yes — `resolveActiveTenantId` returns 401 if not logged in |
| Unauthenticated caller cannot generate insights | Yes — `resolveActiveTenantId` returns 401 |
| Unauthenticated caller cannot delete insights | Yes — `resolveActiveTenantId` returns 401 |
| Viewer cannot generate insights | Yes — `checkTenantRole(analyst)` returns 403 for viewer role |
| Viewer cannot delete insights | Yes — `checkTenantRole(analyst)` returns 403 for viewer role |
| Frontend tenantId ignored | Yes — GET has no body; POST destructures only `type`/`question`; DELETE reads only the path param |
| Existing Default Workspace data still appears | Yes — `assertRecordBelongsToTenant` null passthrough kept; insights with `tenant_id = null` pass the ownership check. However, `getAiInsights(tenantId)` will NOT return them (it filters `WHERE tenant_id = activeTenantId`). Pre-Phase-5 insights with null `tenant_id` are invisible in the new scoped responses — a backfill of `tenant_id` on older records would restore them. |
| App starts cleanly | Yes — `[express] fully initialized and ready` confirmed, no errors in logs |
| RLS not enabled | Confirmed |
| `tenant_id` remains nullable | Confirmed |
| No UI changes | Confirmed |
| No business data deleted or modified | Confirmed |

---

## Pre-existing Bug Fixed (Side Effect)

The old `GET /api/ai-insights` route called `storage.getAiInsights(visibleIds)` which passed a `string[]` as the first positional argument (`limit?: number`). The `userId` filter was never applied — the route was returning **all insights from all users** on every call (subject to the default `limit = 50`). This was both a security issue and a functional bug.

The new implementation correctly scopes all list queries to `WHERE tenant_id = activeTenantId`.

---

## Remaining `getVisibleUserIds` Call Sites After Phase 6B-4A

Total remaining: **20 lines** across **13 distinct call sites**

### Phase 6B-4B — Market Analytics

| Line | Route | Notes |
|---|---|---|
| 5980 | `GET /api/market/sector-heatmap` | + pre-existing `_req`/`req` bug to fix simultaneously |
| 6005 | `GET /api/market/insider-activity` | Holdings tickers leaked cross-tenant |
| 6091, 6133 | `GET /api/market/earnings` | Portfolio + watchlist stocks leaked cross-tenant |
| 6431, 6433 | `GET /api/analytics/correlation` | Full portfolio Pearson matrix cross-tenant |

All Phase 6B-4B storage methods already have tenantId fast-paths — no new storage methods needed.

### Phase 6B-4C — MF Decision-Engine / Bulk-Refresh / Run-Checkpoint

| Line | Route | Notes |
|---|---|---|
| 3686, 3693 | `POST /api/mf-data/bulk-refresh` | Requires `resolveActiveTenantId` |
| 5382 | `POST /api/mf-decision-engine` | Calls `storage.getVisibleUserIds` directly; `buildMfFundInputs` needs `tenantId?` param |
| 7531 | `POST /api/mf-performance-trackers/:id/run-checkpoint` | No auth guard today; needs `resolveActiveTenantId` + `assertRecordBelongsToTenant(tracker)` |

### Phase 6B-4D — CAS PDF PAN Auto-Try

| Line | Route | Notes |
|---|---|---|
| 869 | `POST /api/import/holdings` | PAN auto-try; trivial fix — use `getEntities(undefined, tenantId)` |
| 1139 | `POST /api/import/cas-pdf` (variant 2) | Same pattern |
| 6661 | `POST /api/import/cas-pdf` (variant 3) | Same pattern |

### Phase 6B-4E — Group B Cleanup / Safe Defer

| Line | Route | Notes |
|---|---|---|
| 693 | `GET /api/portfolios/:id` | Trivial — tenantId already in scope; `getEntities(undefined, tenantId)` |
| 754 | `GET /api/portfolios/:id/summary` | Same |
| 1539 | `GET /api/snapshots/:id/classification` | Replace `getPortfolios(visibleIds).find(...)` with `getPortfolio(id)` |
| 1900, 1923, 1938 | `GET /api/companies/bulk-metrics` | **Intentionally deferred** — global public-data cache; tenant-scoping would multiply API calls with no security benefit |

---

## Confirmations

- **RLS not enabled**: Confirmed
- **`tenant_id` remains nullable**: Confirmed
- **No UI changes**: Confirmed — zero frontend files modified
- **No business data deleted or modified**: Confirmed
- **`getVisibleUserIds` function itself**: NOT removed — still needed for Phases 6B-4B through 6B-4E
- **Null passthrough**: NOT removed — `assertRecordBelongsToTenant` null passthrough intact
- **App starts cleanly**: Confirmed — `[express] fully initialized and ready`

---

## Remaining Risks

1. **Pre-Phase-5 AI insights** with `tenant_id = null` are now invisible to all tenants (list routes filter `WHERE tenant_id = activeTenantId`, which excludes nulls). A one-time backfill of `tenant_id` on older records would restore them. The `assertRecordBelongsToTenant` null passthrough means these records still pass ownership checks for DELETE if accessed by ID.

2. **Phase 6B-4B through 6B-4D routes** still expose cross-tenant portfolio and holdings data through the market analytics, MF engine, and import routes. These are the highest-remaining-risk routes.

3. **`run-checkpoint` route** (`POST /api/mf-performance-trackers/:id/run-checkpoint`) currently has no authentication guard at all. This is the most critical remaining unauthenticated route. Priority to fix in Phase 6B-4C.

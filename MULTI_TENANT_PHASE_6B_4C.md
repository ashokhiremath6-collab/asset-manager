# Multi-Tenant Phase 6B-4C — MF Engine & Checkpoint Routes

## Summary

Phase 6B-4C converts the mutual fund decision engine, MF bulk-refresh, and MF performance tracker run-checkpoint routes from `getVisibleUserIds`-based access to `resolveActiveTenantId` + tenant-scoped storage.

**Routes changed:** 3  
**`getVisibleUserIds` call sites eliminated:** 5  
**Storage methods added:** 0  
**Helper functions modified:** 1 (`buildMfFundInputs`)

---

## 1. Routes Changed

### A. `POST /api/mf-data/bulk-refresh`

| | Before | After |
|---|---|---|
| Auth | None | `resolveActiveTenantId` (401 if unauthenticated) |
| Role check | None | `checkTenantRole(analyst)` (403 for viewers) |
| Portfolio fetch | `getPortfolios(getVisibleUserIds(req))` | `getPortfolios(undefined, tenantId)` |
| Snapshot fetch | `getSnapshotsByUserIds(getVisibleUserIds(req))` | `getSnapshotsByTenantId(tenantId)` |
| `getVisibleUserIds` calls removed | 2 | 0 |
| Global data left global | `getAllMutualFundData()`, `getCompanies()`, AMFI/Groww NAV/scheme fetches | ✓ |
| Response shape preserved | Yes | — |

**Helper/storage methods changed:** None — `getPortfolios(undefined, tenantId)` and `getSnapshotsByTenantId(tenantId)` already existed from Phases 6B-1 and 6B-2.

**Tenant-scoped inputs:** MF portfolio list, snapshot list, holdings per snapshot.  
**Public/global data:** `storage.getCompanies()` (reference data), scheme search, AMFI NAV calculations, Groww fund enrichment.

---

### B. `POST /api/mf-decision-engine`

| | Before | After |
|---|---|---|
| Auth | None | `resolveActiveTenantId` (401 if unauthenticated) |
| Role check | None | `checkTenantRole(analyst)` (403 for viewers) |
| User/tenant resolution | `storage.getVisibleUserIds(getUserId(req))` | `tenantId` from `resolveActiveTenantId` |
| `buildMfFundInputs` call | `buildMfFundInputs(visibleIds)` | `buildMfFundInputs(undefined, tenantId)` |
| `getVisibleUserIds` calls removed | 1 | 0 |
| Global data left global | Benchmark cache, `getAppSetting`, mfapi.in/Groww NAV fetches, `runDecisionEngine` scoring | ✓ |
| Response shape preserved | Yes | — |

**Helper changed:** `buildMfFundInputs` — see §3 below.  
**Tenant-scoped inputs:** All MF portfolios, snapshots, holdings, entities fed to the decision engine.

---

### C. `POST /api/mf-performance-trackers/:id/run-checkpoint`

| | Before | After |
|---|---|---|
| Auth | **None (completely unguarded)** | `resolveActiveTenantId` (401 if unauthenticated) |
| Role check | None | `checkTenantRole(analyst)` (403 for viewers) |
| Tracker ownership | Not checked | `assertRecordBelongsToTenant(tracker, tenantId, res)` → 404 if cross-tenant |
| Portfolio fetch | `getPortfolios(getVisibleUserIds(req))` | `getPortfolios(undefined, tenantId)` |
| Entity fetch | `getEntities(getVisibleUserIds(req))` | `getEntities(undefined, tenantId)` |
| Decision engine call | `buildMfFundInputs(getUserId(req))` | `buildMfFundInputs(undefined, tenantId)` |
| `getVisibleUserIds` calls removed | 1 | 0 |
| Global data left global | `getMfSnapshotFunds`, `getMfPortfolioSnapshot`, `fetchNavHistory` (mfapi.in), `getCompanies()`, `runDecisionEngine` | ✓ |
| Response shape preserved | Yes | — |

**Security note:** This route had **no authentication at all** before this phase. Any unauthenticated caller could trigger a heavyweight decision engine run against another user's data. Fixed.

**Tenant-scoped inputs:** Tracker (verified via `assertRecordBelongsToTenant`), current MF portfolio list, entity map, holdings, decision engine inputs.

---

## 2. Helper Function Changed: `buildMfFundInputs`

**Signature before:**
```typescript
async function buildMfFundInputs(userId?: string | string[])
```

**Signature after:**
```typescript
async function buildMfFundInputs(userId?: string | string[], tenantId?: string)
```

**Internal changes when `tenantId` is provided:**

| Call | Before | After |
|---|---|---|
| Portfolio fetch | `storage.getPortfolios(userId)` | `storage.getPortfolios(undefined, tenantId)` |
| Snapshot fetch | `storage.getSnapshotsByUserIds([...userId])` | `storage.getSnapshotsByTenantId(tenantId)` |
| Entity fetch | `storage.getEntities(userId)` | `storage.getEntities(undefined, tenantId)` |

**Backwards-compatible:** When called with only `userId` (no `tenantId`), behaviour is identical to before. The only caller that still uses `userId` is the run-checkpoint route's baseline tracker lookup (previously `getUserId(req)`) — now also converted to `tenantId`.

---

## 3. Security Checks

| Check | Status |
|---|---|
| `getVisibleUserIds` no longer used in Phase 6B-4C routes | ✓ Confirmed |
| MF bulk-refresh uses only active tenant portfolios/snapshots/holdings | ✓ |
| MF decision engine receives only active tenant fund inputs | ✓ |
| Run-checkpoint requires authentication | ✓ (was completely absent before) |
| Run-checkpoint verifies tracker belongs to active tenant | ✓ `assertRecordBelongsToTenant` |
| Viewer role receives 403 for all three routes | ✓ `checkTenantRole(analyst)` |
| `tenantId` from request body/query ignored | ✓ — resolved server-side via `resolveActiveTenantId` only |
| Existing Default Workspace data continues to work | ✓ — null tenantId passthrough preserved in all storage fast-paths |
| App starts cleanly | ✓ |

---

## 4. Remaining `getVisibleUserIds` Call Sites After Phase 6B-4C

Total remaining: **9 call sites** across 7 line groups.

### Phase 6B-4D — CAS PDF PAN auto-try (3 sites)
| Line | Route | Notes |
|---|---|---|
| ~870 | `POST /api/portfolios/import-cas-pdf` | PAN auto-resolve from CAS statement — entity lookup |
| ~1140 | `POST /api/portfolios/import-cas-pdf` (second path) | Same route, alternative branch |
| ~6681 | CAS PDF re-parse route | Entity lookup after re-parse |

These involve reading entity lists to match PAN → entity during CAS PDF import. Need careful review: should the entity lookup be tenant-scoped (yes), and whether PAN matching crosses tenant boundary (it must not).

### Phase 6B-4E — Cleanup / Safe Defer (3 sites)
| Line | Route | Notes |
|---|---|---|
| ~694 | `GET /api/entities` or nearby | Trivial `getEntities` call — low risk |
| ~755 | Snapshot or portfolio detail | Trivial — low risk |
| ~1540 | Snapshot portfolio lookup | `getPortfolios(...).find(...)` — minor |

These are low-risk reads that do not produce cross-tenant output in practice (results are filtered or used as reference only). Safe to defer.

### Intentional Defer — Bulk Metrics (3 sites)
| Line | Route | Notes |
|---|---|---|
| ~1901 | `GET /api/bulk-metrics` trigger | Background refresh, intentionally shared cache |
| ~1924 | `GET /api/bulk-metrics` second trigger | Same |
| ~1939 | `GET /api/bulk-metrics` main body | Cache is per-session/global; product decision needed on whether to tenant-scope |

Bulk metrics is a performance cache layer. Converting it to tenant-scope would require per-tenant cache keys. Deferred pending product/performance discussion.

---

## 5. Confirmations

- **RLS was not enabled.** ✓
- **`tenant_id` remains nullable.** ✓ No schema changes.
- **No UI changes were made.** ✓
- **No business data was deleted or modified** except through tested allowed route behaviour. ✓

---

## 6. Files Changed

| File | Change |
|---|---|
| `server/routes.ts` | 3 routes converted; `buildMfFundInputs` signature + internals updated |
| `MULTI_TENANT_PHASE_6B_4C.md` | This file |

## 7. Remaining Risks

- The `run-checkpoint` route triggers `runDecisionEngine` which makes multiple external API calls (mfapi.in, Groww). These are scoped by MF holdings which are now tenant-scoped, so no cross-tenant data leakage. External API calls themselves are public/global.
- `buildMfFundInputs` still accepts `userId` for backward-compatibility. All internal callers now pass `tenantId` instead; the `userId` path is dead code but retained for safety. Can be removed in a later cleanup phase.

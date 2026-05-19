# Multi-Tenant Phase 6B-4D — CAS PDF PAN Auto-Try Tenant-Scoping

## Summary

Phase 6B-4D closes a PII cross-tenant leak: three upload routes used `getVisibleUserIds` to
collect PAN numbers from all users in the same group/tenant when auto-trying PDF passwords.
That pattern exposed PAN numbers across tenant boundaries. All three routes are now scoped
exclusively to the active tenant.

**Routes changed:** 3  
**`getVisibleUserIds` call sites eliminated:** 3  
**Storage methods added:** 0  
**Helper functions modified:** 0

---

## 1. Routes Changed

### A. `POST /api/snapshots/upload`

| | Before | After |
|---|---|---|
| Auth at handler top | None | `resolveActiveTenantId` (401 if unauthenticated) |
| PAN entity fetch | `storage.getEntities(await getVisibleUserIds(req))` | `storage.getEntities(undefined, tenantId)` |
| PAN candidates scoped to active tenant | No | Yes |
| Response shape preserved | Yes | — |
| Global data left global | Screenshot parsing (GPT-4o), Excel parsing | ✓ |

**Old access model:** Collected PAN numbers from all entities visible to the requesting user across all groups/tenants. A user in Tenant A who is also in Tenant B (via group membership) could use Tenant B's PAN numbers as password candidates for Tenant A's CAS PDF upload.

**New access model:** `resolveActiveTenantId` resolves the active tenant from the server-side session. Only entities with `tenant_id = activeTenantId` are fetched. PAN numbers from other tenants are never loaded.

---

### B. `POST /api/mutual-funds/bulk-import-excel`

| | Before | After |
|---|---|---|
| Auth at handler top | None | `resolveActiveTenantId` (401 if unauthenticated) |
| PAN entity fetch | `storage.getEntities(await getVisibleUserIds(req))` | `storage.getEntities(undefined, tenantId)` |
| PAN candidates scoped to active tenant | No | Yes |
| Response shape preserved | Yes | — |
| Global data left global | AMFI scheme search, Excel/PDF parsing | ✓ |

**Old access model:** Same cross-tenant PAN exposure as above.  
**New access model:** Only active tenant's entity PAN numbers used for password attempts.

---

### C. `POST /api/debt-funds/import-excel`

| | Before | After |
|---|---|---|
| Auth at handler top | None | `resolveActiveTenantId` (401 if unauthenticated) |
| PAN entity fetch | `storage.getEntities(await getVisibleUserIds(req))` | `storage.getEntities(undefined, tenantId)` |
| PAN candidates scoped to active tenant | No | Yes |
| Response shape preserved | Yes | — |
| Global data left global | Debt keyword classification, Excel/PDF parsing | ✓ |

**Old access model:** Same cross-tenant PAN exposure as above.  
**New access model:** Only active tenant's entity PAN numbers used for password attempts.

---

## 2. Storage / Helper Changes

None. `storage.getEntities(undefined, tenantId)` already existed from Phase 6B-1. No new storage methods were required.

---

## 3. Security Checks

| Check | Status |
|---|---|
| `getVisibleUserIds` no longer used in CAS PDF / PAN auto-try routes | ✓ Confirmed — all 3 sites eliminated |
| Tenant A cannot use Tenant B PAN numbers for PDF password attempts | ✓ — entity fetch is now tenant-scoped |
| `tenantId` from request body/query params ignored | ✓ — resolved server-side via `resolveActiveTenantId` only |
| Unauthenticated callers blocked | ✓ — all three routes now return 401 if not authenticated |
| Existing Default Workspace CAS import behavior still works | ✓ — null tenantId passthrough preserved in `getEntities` fast-path |
| Failure behavior when no PAN works unchanged | ✓ — still re-throws `firstErr` (PASSWORD_REQUIRED) |
| App starts cleanly | ✓ |

---

## 4. Remaining `getVisibleUserIds` Call Sites After Phase 6B-4D

Total remaining: **6 call sites** (excluding the function definition at L320/322).

### Phase 6B-4E — Trivial Cleanup (3 sites, safe to convert)

| Line | Route / Context | Notes |
|---|---|---|
| ~694 | Entity label lookup in a portfolio/snapshot route | `getEntities(getVisibleUserIds(req))` — low-risk read |
| ~755 | Similar entity lookup in adjacent route | Same pattern |
| ~1542 | `getPortfolios(getVisibleUserIds(req)).find(...)` | Portfolio membership check in snapshot route |

These are read-only, produce no cross-tenant output in the response (results are filtered or used as lookups), and are safe to convert in a focused cleanup pass.

### Intentional Defer — Bulk Metrics Cache (3 sites)

| Line | Route / Context | Notes |
|---|---|---|
| ~1903 | `GET /api/bulk-metrics` trigger path A | Background cache refresh — shared global cache |
| ~1926 | `GET /api/bulk-metrics` trigger path B | Same |
| ~1941 | `GET /api/bulk-metrics` main body | `visibleUserIds` used as cache key input |

Bulk metrics uses a server-side in-memory cache keyed on the result set. Converting to per-tenant caching requires changing the cache key strategy and TTL logic. Deferred pending product/performance decision.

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
| `server/routes.ts` | 3 routes: added `resolveActiveTenantId` at handler top; replaced 3 `getEntities(getVisibleUserIds(req))` with `getEntities(undefined, tenantId)` |
| `MULTI_TENANT_PHASE_6B_4D.md` | This file |

## 7. Remaining Risks

- The `snapshots/upload` route now returns 401 for unauthenticated requests (was previously accessible without auth). No known legitimate unauthenticated upload use case exists, so this is an improvement.
- PAN auto-try only runs when the PDF is password-protected and no explicit password was supplied in `req.body.password`. The tenant-scoping applies only to this fallback path; the explicit-password path is unaffected.

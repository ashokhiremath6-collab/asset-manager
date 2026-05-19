# Phase 7D — RLS Expansion: watchlist

**Date:** 2026-05-19  
**Status:** COMPLETE — 12/12 tests passed, app running cleanly  
**Pilot tables with RLS enabled:** `goals`, `rebalance_targets`, `watchlist` (3 total)

---

## Files Changed

| File | Change |
|---|---|
| `server/routes.ts` | All 4 watchlist handlers wrapped in `withTenantDbContext`; `tenantId`/`tenant_id` stripped from POST and PATCH bodies |
| `scripts/applyRlsPolicies.ts` | Added `watchlist` block (4 policies + `ENABLE ROW LEVEL SECURITY`) |
| `scripts/testRlsWatchlist.ts` | New — 12-scenario RLS test suite for watchlist |
| `MULTI_TENANT_PHASE_7D_RLS_WATCHLIST.md` | This document |

---

## Routes Wrapped

All four handlers are in `server/routes.ts` (lines 2164–2217).

### GET /api/watchlist

```typescript
app.get("/api/watchlist", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const userId = getUserId(req);
  const data = await withTenantDbContext(userId, tenantId, async () => {
    return storage.getWatchlist(undefined, tenantId);
  });
  res.json(data);
});
```

Changes: added `getUserId(req)`; wrapped `storage.getWatchlist` in `withTenantDbContext`.

### POST /api/watchlist

```typescript
app.post("/api/watchlist", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const userId = getUserId(req);
  const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
  const created = await withTenantDbContext(userId, tenantId, async () => {
    return storage.addToWatchlist({ ...body, userId, tenantId });
  });
  res.json(created);
});
```

Changes: `userId` extracted before callback; both `tenantId` and `tenant_id`
stripped from body (original only stripped camelCase `tenantId`); wrapped in
`withTenantDbContext`.

### PATCH /api/watchlist/:id

```typescript
app.patch("/api/watchlist/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const userId = getUserId(req);
  const existing = await storage.getWatchlistItem(id);   // pre-check outside
  if (!existing) { res.status(404).json({ message: "Not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
  const updated = await withTenantDbContext(userId, tenantId, async () => {
    return storage.updateWatchlistItem(id, body);
  });
  res.json(updated);
});
```

Changes: `userId` extracted before callback; snake_case `tenant_id` also
stripped from body; `updateWatchlistItem` wrapped in `withTenantDbContext`.
`checkTenantRole` and `assertRecordBelongsToTenant` preserved unchanged.

### DELETE /api/watchlist/:id

```typescript
app.delete("/api/watchlist/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const userId = getUserId(req);
  const existing = await storage.getWatchlistItem(id);   // pre-check outside
  if (!existing) { res.status(404).json({ message: "Not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  await withTenantDbContext(userId, tenantId, async () => {
    await storage.removeFromWatchlist(id);
  });
  res.json({ ok: true });
});
```

Changes: `userId` extracted before callback; `removeFromWatchlist` wrapped
in `withTenantDbContext` (void callback). Guards preserved.

---

## SQL Policies Created

```sql
CREATE POLICY watchlist_select_policy ON watchlist
  FOR SELECT
  USING (tenant_id = current_app_tenant_id());

CREATE POLICY watchlist_insert_policy ON watchlist
  FOR INSERT
  WITH CHECK (tenant_id = current_app_tenant_id());

CREATE POLICY watchlist_update_policy ON watchlist
  FOR UPDATE
  USING  (tenant_id = current_app_tenant_id())
  WITH CHECK (tenant_id = current_app_tenant_id());

CREATE POLICY watchlist_delete_policy ON watchlist
  FOR DELETE
  USING (tenant_id = current_app_tenant_id());

ALTER TABLE watchlist ENABLE ROW LEVEL SECURITY;
```

---

## RLS Status

```
relname           | relrowsecurity | relforcerowsecurity
goals             | t              | f
rebalance_targets | t              | f
watchlist         | t              | f
```

Exactly **3 tables** have RLS enabled. No other table affected. FORCE ROW
LEVEL SECURITY is `false` on all three.

---

## applyRlsPolicies.ts Update

The `watchlist` block was added after the `goals` block. Startup log:

```
[rls] SQL helper functions: OK
[rls] rebalance_targets: 4 policies applied, RLS enabled
[rls] goals:             4 policies applied, RLS enabled
[rls] watchlist:         4 policies applied, RLS enabled
[rls] All RLS policies applied successfully.
```

Idempotent: `DROP POLICY IF EXISTS` before each `CREATE POLICY` means the
script can be run any number of times without error.

---

## Test Results

```
$ npx tsx scripts/testRlsWatchlist.ts

=== Phase 7D — RLS pilot: watchlist ===

  setup  rls_test_role_phase7d created and granted

Test 1:  PASS  Exactly 3 tables have RLS enabled: goals, rebalance_targets, watchlist
Test 2:  PASS  All 4 policies present (SELECT / INSERT / UPDATE / DELETE)
Test 3:  PASS  Inserted test watchlist item (app user / table owner bypasses RLS)
Test 4:  PASS  Non-owner: 0 rows without tenant context (RLS SELECT enforced)
Test 5:  PASS  Non-owner: test item visible with correct tenant context
Test 6:  PASS  Non-owner: 0 rows with wrong tenant context (cross-tenant isolation)
Test 7:  PASS  Non-owner: INSERT with mismatched tenant_id rejected —
               "new row violates row-level security policy for table watchlist"
Test 8:  PASS  Non-owner: UPDATE own-tenant row succeeded
Test 9:  PASS  Non-owner: UPDATE cross-tenant row affected 0 rows (RLS USING enforced)
Test 10: PASS  Non-owner: DELETE cross-tenant row affected 0 rows (RLS enforced)
Test 11: PASS  Non-owner: DELETE own-tenant row succeeded (cleanup done)
Test 12: PASS  app.active_tenant_id is '' outside transaction (no leakage)
Test 12: PASS  app.current_user_id is '' outside transaction (no leakage)

All 12 tests PASSED.
```

**Combined across all phases: 36/36 tests passing.**

---

## App Verification

### Startup

```
> db:push  → [✓] Changes applied
> db:rls   → [rls] rebalance_targets: 4 policies applied, RLS enabled
              [rls] goals:             4 policies applied, RLS enabled
              [rls] watchlist:         4 policies applied, RLS enabled
              [rls] All RLS policies applied successfully.
> dev      → 1:41:57 PM [express] fully initialized and ready
```

No TypeScript compile errors. No runtime errors from the watchlist changes.

### Route guard matrix

| Route | resolveActiveTenantId | checkTenantRole("analyst") | assertRecordBelongsToTenant | withTenantDbContext |
|---|---|---|---|---|
| `GET /api/watchlist` | ✓ | — (viewers can read) | — | ✓ |
| `POST /api/watchlist` | ✓ | ✓ | — (stamps tenantId server-side) | ✓ |
| `PATCH /api/watchlist/:id` | ✓ | ✓ | ✓ | ✓ |
| `DELETE /api/watchlist/:id` | ✓ | ✓ | ✓ | ✓ |

Viewer write restriction remains enforced at route level (PATCH + DELETE
return HTTP 403 for viewer-role members).

### No audit events

Unlike `goals`, the watchlist routes do not call `createAuditEvent`. There is
nothing to wrap atomically beyond the single storage call. This is consistent
with the pre-Phase 7D behaviour and requires no change.

---

## Rollback SQL

Execute only if something is broken. Does not affect `rebalance_targets` or
`goals`.

```sql
ALTER TABLE watchlist DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS watchlist_select_policy ON watchlist;
DROP POLICY IF EXISTS watchlist_insert_policy ON watchlist;
DROP POLICY IF EXISTS watchlist_update_policy ON watchlist;
DROP POLICY IF EXISTS watchlist_delete_policy ON watchlist;
```

After rollback SQL, also remove the `watchlist` block from
`scripts/applyRlsPolicies.ts`. The `withTenantDbContext` wrappers can remain
in routes — they are backward-compatible with RLS disabled.

---

## Remaining Risks

### Table-owner bypass (unchanged)

The app DB user (`postgres`) owns all three RLS tables and bypasses policies.
Application-layer guards remain the active enforcement. FORCE RLS deferred
to Phase 7H pending all tenant-owned tables being wrapped.

### GET /api/watchlist — viewer read access

`GET /api/watchlist` has no `checkTenantRole` guard — any authenticated
tenant member including viewers can read the watchlist. This is the same
product decision as `GET /api/goals` and `GET /api/rebalance-targets`. No
change needed.

---

## Recommendation: Next Pilot Table

Three tables now have RLS enabled. The pilot pattern is stable and repeatable
across three distinct table shapes (pure CRUD, CRUD with audit events, CRUD
with PATCH instead of PUT).

**Recommended next candidate: `notes` (Phase 7E)**

Notes requires two storage-method fixes before RLS can be safely applied:

1. `getNotesByCompany(companyId)` — add optional `tenantId` parameter so
   the lookup uses the `idx_notes_tenant_company` composite index and returns
   only the calling tenant's note for a company.

2. `upsertNote(note)` — call the tenant-aware `getNotesByCompany` and add
   `AND tenant_id = note.tenantId` to the UPDATE WHERE clause to prevent
   cross-tenant overwrite.

These are correctness fixes with no backward-compatibility risk (0 rows,
`tenant_id NOT NULL`). Once applied, the route wrapping (2 routes) and RLS
policy (4 policies) follow the established pattern.

After `notes`: `decisions` (fix in-memory tenant filter on
`GET /api/companies/:id/decisions`) → `researched_equities` → Phase 7H
(FORCE RLS after all tenant-owned tables wrapped).

> **Phase 7E has not been started and will not be started until explicitly authorised.**

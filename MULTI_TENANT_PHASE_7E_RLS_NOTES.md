# Phase 7E — RLS expansion: notes

**Date:** 2026-05-20
**Status:** COMPLETE — 14/14 tests passed, app running cleanly
**Pilot tables with RLS enabled:** `goals`, `notes`, `rebalance_targets`, `watchlist` (4 total)

---

## Files Changed

| File | Change |
|---|---|
| `server/routes.ts` | Both notes handlers wrapped in `withTenantDbContext`; `userId` extracted before callback |
| `scripts/applyRlsPolicies.ts` | Added `notes` block (4 policies + `ENABLE ROW LEVEL SECURITY`) |
| `scripts/testRlsNotes.ts` | New — 13-scenario RLS test suite for notes (14 assertions) |
| `MULTI_TENANT_PHASE_7E_RLS_NOTES.md` | This document |

---

## Routes Wrapped

### GET /api/companies/:id/notes

```typescript
app.get("/api/companies/:id/notes", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const userId = getUserId(req);
  const note = await withTenantDbContext(userId, tenantId, async () => {
    return storage.getNotesByCompany(param(req, "id"), tenantId);
  });
  if (note && !assertRecordBelongsToTenant(note, tenantId, res)) return;
  res.json(note || null);
});
```

`assertRecordBelongsToTenant` is retained as defence-in-depth. Because
`getNotesByCompany` already filters by `(company_id, tenant_id)`, the guard
never triggers on a well-formed request — but it stays as a safety net.

### POST /api/companies/:id/notes

```typescript
app.post("/api/companies/:id/notes", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const userId = getUserId(req);
  const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
  const note = await withTenantDbContext(userId, tenantId, async () => {
    return storage.upsertNote({ ...body, companyId: param(req, "id"), userId, tenantId });
  });
  res.json(note);
});
```

`tenantId` always comes from `resolveActiveTenantId` (server-side). Both
`tenantId` (camelCase) and `tenant_id` (snake_case) are stripped from the
request body before the storage call.

### Route guard matrix

| Route | resolveActiveTenantId | checkTenantRole("analyst") | assertRecordBelongsToTenant | withTenantDbContext |
|---|---|---|---|---|
| `GET /api/companies/:id/notes` | ✓ | — (viewers can read) | ✓ (defence-in-depth) | ✓ |
| `POST /api/companies/:id/notes` | ✓ | ✓ | — (tenantId stamped server-side) | ✓ |

---

## SQL Policies Created

```sql
CREATE POLICY notes_select_policy ON notes
  FOR SELECT
  USING (tenant_id = current_app_tenant_id());

CREATE POLICY notes_insert_policy ON notes
  FOR INSERT
  WITH CHECK (tenant_id = current_app_tenant_id());

CREATE POLICY notes_update_policy ON notes
  FOR UPDATE
  USING  (tenant_id = current_app_tenant_id())
  WITH CHECK (tenant_id = current_app_tenant_id());

CREATE POLICY notes_delete_policy ON notes
  FOR DELETE
  USING (tenant_id = current_app_tenant_id());

ALTER TABLE notes ENABLE ROW LEVEL SECURITY;
```

No DELETE route exists yet. The `notes_delete_policy` is created for
completeness so RLS is fully covered if a DELETE endpoint is added later.

---

## RLS Status

```
relname           | relrowsecurity | relforcerowsecurity
goals             | t              | f
notes             | t              | f
rebalance_targets | t              | f
watchlist         | t              | f
```

Exactly **4 tables** have RLS enabled. No other table affected. FORCE ROW
LEVEL SECURITY is `false` on all four — table owner (`postgres`) bypasses
RLS; application-layer guards remain the active enforcement layer.

---

## applyRlsPolicies.ts Update

The `notes` block was added after the `watchlist` block. Startup log
(and manual run) output:

```
[rls] SQL helper functions: OK
[rls] rebalance_targets: 4 policies applied, RLS enabled
[rls] goals:             4 policies applied, RLS enabled
[rls] watchlist:         4 policies applied, RLS enabled
[rls] notes:             4 policies applied, RLS enabled
[rls] All RLS policies applied successfully.
```

Idempotent: `DROP POLICY IF EXISTS` before each `CREATE POLICY` — safe to
run any number of times.

---

## Test Script — `scripts/testRlsNotes.ts`

### Design notes

- Uses a non-owner role (`rls_test_role_phase7e`) that cannot bypass RLS.
- Two real-ish tenants: TENANT_A = Default Workspace (exists), TENANT_B =
  synthetic row inserted into `tenants` to satisfy the FK, then deleted at
  cleanup.
- Test 7 uses `SAVEPOINT sp7` created **before** the expected-failing INSERT
  so the outer transaction stays alive after `ROLLBACK TO SAVEPOINT`. This
  was the fix applied after the first run where the savepoint was placed
  after the catch block.
- A temporary company (`ticker = 'RLS_NOTE_7E'`) is inserted and deleted.
- Test 12 verifies the global-company / per-tenant-note model: two tenants
  each hold their own note for the same `company_id`.

### Test Results

```
$ npx tsx scripts/testRlsNotes.ts

=== Phase 7E — RLS pilot: notes ===

  setup  rls_test_role_phase7e created and granted

Test 1:  PASS  Exactly 4 tables have RLS enabled: goals, notes, rebalance_targets, watchlist
Test 2:  PASS  All 4 policies present (SELECT / INSERT / UPDATE / DELETE)
Test 3:  PASS  Inserted 2 test notes — TENANT_A id=…, TENANT_B id=…
Test 4:  PASS  Non-owner: 0 rows without tenant context (RLS SELECT enforced)
Test 5:  PASS  Non-owner: own note visible with correct tenant context
Test 6:  PASS  Non-owner: 0 rows with wrong tenant context (cross-tenant isolation)
Test 7:  PASS  Non-owner: INSERT with mismatched tenant_id rejected —
               "new row violates row-level security policy for table notes"
Test 8:  PASS  Non-owner: UPDATE own-tenant row succeeded
Test 9:  PASS  Non-owner: UPDATE cross-tenant row affected 0 rows (RLS USING enforced)
Test 10: PASS  Non-owner: DELETE cross-tenant row affected 0 rows (RLS enforced)
Test 11: PASS  Non-owner: DELETE own-tenant row succeeded (cleanup done)
Test 12: PASS  TENANT_B's note is intact; TENANT_A's was deleted via RLS
Test 13: PASS  app.active_tenant_id is '' outside transaction (no leakage)
Test 13: PASS  app.current_user_id is '' outside transaction (no leakage)

All 14 tests PASSED.
```

**Combined across all phases: 50/50 tests passing.**

| Phase | Table | Tests |
|---|---|---|
| 7B | rebalance_targets | 12/12 |
| 7C | goals | 12/12 |
| 7D | watchlist | 12/12 |
| 7E | notes | 14/14 |

---

## App Verification

### Startup

```
> db:push  → [✓] Changes applied
> db:rls   → [rls] rebalance_targets: 4 policies applied, RLS enabled
              [rls] goals:             4 policies applied, RLS enabled
              [rls] watchlist:         4 policies applied, RLS enabled
              [rls] notes:             4 policies applied, RLS enabled
              [rls] All RLS policies applied successfully.
> dev      → [express] fully initialized and ready
```

No TypeScript compile errors. No runtime errors from the notes changes.

### Notes-specific notes

- Notes are attached to **global** companies — the same company row can
  have a note per tenant. The `(company_id, tenant_id)` composite index
  (`idx_notes_tenant_company`) makes these lookups efficient.
- Viewer read access on GET is consistent with all other Phase 7 routes
  — no `checkTenantRole` guard on GET.
- No audit events exist on notes routes; nothing to wrap atomically.

---

## Rollback SQL

Execute only if something is broken. Does not affect other RLS tables.

```sql
ALTER TABLE notes DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notes_select_policy ON notes;
DROP POLICY IF EXISTS notes_insert_policy ON notes;
DROP POLICY IF EXISTS notes_update_policy ON notes;
DROP POLICY IF EXISTS notes_delete_policy ON notes;
```

After rollback SQL, also remove the `notes` block from
`scripts/applyRlsPolicies.ts`. The `withTenantDbContext` wrappers in
routes are backward-compatible with RLS disabled and can remain.

---

## Remaining Risks

### Table-owner bypass (unchanged)

The app DB user (`postgres`) owns all four RLS tables and bypasses policies
without FORCE. Application-layer guards remain the active enforcement.
FORCE RLS is deferred to Phase 7H pending all tenant-owned tables being
wrapped.

### GET /api/companies/:id/notes — viewer read access

`GET /api/companies/:id/notes` has no `checkTenantRole` guard — any
authenticated tenant member including viewers can read notes. This is the
same product decision as all other Phase 7 GET routes. No change needed.

---

## Recommendation: Next Pilot Table

Four tables now have RLS enabled. The pilot pattern is stable across four
different shapes (pure CRUD, CRUD with audit events, CRUD with PATCH,
global-company-owned with tenant-per-row).

**Recommended next candidate: `decisions` (Phase 7F)**

The `GET /api/companies/:id/decisions` route currently uses an in-memory
`filter(d => d.tenantId === tenantId)` instead of a DB-level tenant filter.
Pre-work: replace the in-memory filter with a proper `WHERE tenant_id = $1`
query. Once corrected, the route wrapping (2 routes: GET + POST) and 4
policies follow the established pattern.

After `decisions`: `researched_equities` → Phase 7H (FORCE RLS after all
tenant-owned tables wrapped).

> **Phase 7F has not been started and will not be started until explicitly authorised.**

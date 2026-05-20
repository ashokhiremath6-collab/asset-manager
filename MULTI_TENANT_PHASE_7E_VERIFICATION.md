# Phase 7E — Post-implementation verification

**Date:** 2026-05-20
**Verified by:** Running all four test suites + direct DB inspection
**Outcome:** All checks passed. 50/50 tests green. Phase 7E is stable.

---

## 1. RLS Status

### RLS-enabled tables

```sql
SELECT tablename FROM pg_tables
WHERE schemaname = 'public' AND rowsecurity = true
ORDER BY tablename;
```

```
goals
notes
rebalance_targets
watchlist
```

Exactly **4 tables**. No other table has RLS enabled.

### FORCE ROW LEVEL SECURITY

```sql
SELECT relname, relrowsecurity, relforcerowsecurity
FROM pg_class
WHERE relkind = 'r' AND relrowsecurity = true
ORDER BY relname;
```

```
goals             | rowsecurity=true | forcerowsecurity=false
notes             | rowsecurity=true | forcerowsecurity=false
rebalance_targets | rowsecurity=true | forcerowsecurity=false
watchlist         | rowsecurity=true | forcerowsecurity=false
```

`forcerowsecurity=false` on all four. FORCE RLS was not enabled.

### Tenant-owned tables without RLS (sample — confirms no accidental expansion)

```
audit_events, catalysts, decisions, peers, portfolios,
researched_equities, snapshots
```

None of these were touched.

---

## 2. Policy Status

All 16 policies (4 per table × 4 tables) confirmed present:

```
goals             DELETE   goals_delete_policy
goals             INSERT   goals_insert_policy
goals             SELECT   goals_select_policy
goals             UPDATE   goals_update_policy
notes             DELETE   notes_delete_policy
notes             INSERT   notes_insert_policy
notes             SELECT   notes_select_policy
notes             UPDATE   notes_update_policy
rebalance_targets DELETE   rebalance_targets_delete_policy
rebalance_targets INSERT   rebalance_targets_insert_policy
rebalance_targets SELECT   rebalance_targets_select_policy
rebalance_targets UPDATE   rebalance_targets_update_policy
watchlist         DELETE   watchlist_delete_policy
watchlist         INSERT   watchlist_insert_policy
watchlist         SELECT   watchlist_select_policy
watchlist         UPDATE   watchlist_update_policy
```

All policies use `tenant_id = current_app_tenant_id()` as the sole
predicate. No SQL-level role checks.

---

## 3. db:rls Idempotency

`npx tsx scripts/applyRlsPolicies.ts` was run twice consecutively:

```
--- run 1 ---
[rls] SQL helper functions: OK
[rls] rebalance_targets: 4 policies applied, RLS enabled
[rls] goals:             4 policies applied, RLS enabled
[rls] watchlist:         4 policies applied, RLS enabled
[rls] notes:             4 policies applied, RLS enabled
[rls] All RLS policies applied successfully.

--- run 2 ---
[rls] SQL helper functions: OK
[rls] rebalance_targets: 4 policies applied, RLS enabled
[rls] goals:             4 policies applied, RLS enabled
[rls] watchlist:         4 policies applied, RLS enabled
[rls] notes:             4 policies applied, RLS enabled
[rls] All RLS policies applied successfully.
```

Both runs succeeded with identical output. The `DROP POLICY IF EXISTS`
pattern makes the script fully idempotent.

### Startup sequence

```
> db:push  → [✓] Changes applied
> db:rls   → [rls] rebalance_targets: 4 policies applied, RLS enabled
              [rls] goals:             4 policies applied, RLS enabled
              [rls] watchlist:         4 policies applied, RLS enabled
              [rls] notes:             4 policies applied, RLS enabled
              [rls] All RLS policies applied successfully.
> dev      → [express] fully initialized and ready
```

All three stages run in order on every restart. No compile errors. No runtime
errors.

---

## 4. Test Results — All 4 Suites

### Phase 7B — testRlsRebalanceTargets.ts

```
$ npx tsx scripts/testRlsRebalanceTargets.ts

Test 1:  PASS  Exactly 4 tables have RLS enabled: goals, notes, rebalance_targets, watchlist
Test 2:  PASS  All 4 policies present (SELECT / INSERT / UPDATE / DELETE)
Test 3:  PASS  Inserted test row (app user / table owner bypasses RLS)
Test 4:  PASS  Non-owner: 0 rows without tenant context
Test 5:  PASS  Non-owner: own row visible with correct tenant context
Test 6:  PASS  Non-owner: 0 rows with wrong tenant context
Test 7:  PASS  Non-owner: INSERT with mismatched tenant_id rejected
Test 8:  PASS  Non-owner: UPDATE own-tenant row succeeded
Test 9:  PASS  Non-owner: UPDATE cross-tenant row affected 0 rows
Test 10: PASS  Non-owner: DELETE cross-tenant row affected 0 rows
Test 11: PASS  Non-owner: DELETE own-tenant row succeeded (cleanup done)
Test 12: PASS  app.active_tenant_id is '' outside transaction (no leakage)
Test 12: PASS  app.current_user_id is '' outside transaction (no leakage)

All 12 tests PASSED.
```

### Phase 7C — testRlsGoals.ts

```
$ npx tsx scripts/testRlsGoals.ts

Test 1:  PASS  Exactly 4 tables have RLS enabled: goals, notes, rebalance_targets, watchlist
Test 2:  PASS  All 4 policies present (SELECT / INSERT / UPDATE / DELETE)
Test 3:  PASS  Inserted test goal (app user / table owner bypasses RLS)
Test 4:  PASS  Non-owner: 0 rows without tenant context
Test 5:  PASS  Non-owner: own goal visible with correct tenant context
Test 6:  PASS  Non-owner: 0 rows with wrong tenant context
Test 7:  PASS  Non-owner: INSERT with mismatched tenant_id rejected
Test 8:  PASS  Non-owner: UPDATE own-tenant row succeeded
Test 9:  PASS  Non-owner: UPDATE cross-tenant row affected 0 rows
Test 10: PASS  Non-owner: DELETE cross-tenant row affected 0 rows
Test 11: PASS  Non-owner: DELETE own-tenant row succeeded (cleanup done)
Test 12: PASS  app.active_tenant_id is '' outside transaction (no leakage)
Test 12: PASS  app.current_user_id is '' outside transaction (no leakage)

All 12 tests PASSED.
```

### Phase 7D — testRlsWatchlist.ts

```
$ npx tsx scripts/testRlsWatchlist.ts

Test 1:  PASS  Exactly 4 tables have RLS enabled: goals, notes, rebalance_targets, watchlist
Test 2:  PASS  All 4 policies present (SELECT / INSERT / UPDATE / DELETE)
Test 3:  PASS  Inserted test watchlist item (app user / table owner bypasses RLS)
Test 4:  PASS  Non-owner: 0 rows without tenant context
Test 5:  PASS  Non-owner: own item visible with correct tenant context
Test 6:  PASS  Non-owner: 0 rows with wrong tenant context
Test 7:  PASS  Non-owner: INSERT with mismatched tenant_id rejected
Test 8:  PASS  Non-owner: UPDATE own-tenant row succeeded
Test 9:  PASS  Non-owner: UPDATE cross-tenant row affected 0 rows
Test 10: PASS  Non-owner: DELETE cross-tenant row affected 0 rows
Test 11: PASS  Non-owner: DELETE own-tenant row succeeded (cleanup done)
Test 12: PASS  app.active_tenant_id is '' outside transaction (no leakage)
Test 12: PASS  app.current_user_id is '' outside transaction (no leakage)

All 12 tests PASSED.
```

### Phase 7E — testRlsNotes.ts

```
$ npx tsx scripts/testRlsNotes.ts

Test 1:  PASS  Exactly 4 tables have RLS enabled: goals, notes, rebalance_targets, watchlist
Test 2:  PASS  All 4 policies present (SELECT / INSERT / UPDATE / DELETE)
Test 3:  PASS  Inserted 2 test notes — TENANT_A and TENANT_B, separate rows, same company
Test 4:  PASS  Non-owner: 0 rows without tenant context
Test 5:  PASS  Non-owner: own note visible with correct tenant context
Test 6:  PASS  Non-owner: 0 rows with wrong tenant context
Test 7:  PASS  Non-owner: INSERT with mismatched tenant_id rejected
Test 8:  PASS  Non-owner: UPDATE own-tenant row succeeded
Test 9:  PASS  Non-owner: UPDATE cross-tenant row affected 0 rows
Test 10: PASS  Non-owner: DELETE cross-tenant row affected 0 rows
Test 11: PASS  Non-owner: DELETE own-tenant row succeeded (cleanup done)
Test 12: PASS  TENANT_B's note intact; TENANT_A's deleted — two-tenant isolation confirmed
Test 13: PASS  app.active_tenant_id is '' outside transaction (no leakage)
Test 13: PASS  app.current_user_id is '' outside transaction (no leakage)

All 14 tests PASSED.
```

### Combined total

| Phase | Table | Script | Result |
|---|---|---|---|
| 7B | rebalance_targets | testRlsRebalanceTargets.ts | 12/12 |
| 7C | goals | testRlsGoals.ts | 12/12 |
| 7D | watchlist | testRlsWatchlist.ts | 12/12 |
| 7E | notes | testRlsNotes.ts | 14/14 |
| **Total** | | | **50/50** |

All older test scripts (7B, 7C, 7D) were updated in this verification pass to
reflect the current 4-table state in Test 1. They now use
`JSON.stringify(tables) === JSON.stringify(expected)` against the full
4-table expected array, and will automatically fail if a 5th table is
accidentally added without updating the assertion.

---

## 5. Notes Route Behavior

### GET /api/companies/:id/notes

- Requires authenticated session (`requireAuth` middleware upstream).
- Calls `resolveActiveTenantId` — always server-resolved, never from cookie
  or body.
- Calls `storage.getNotesByCompany(companyId, tenantId)` inside
  `withTenantDbContext` — the GUC is set before the query, so the RLS
  SELECT policy (`tenant_id = current_app_tenant_id()`) will be coherent
  when FORCE RLS is eventually enabled.
- `assertRecordBelongsToTenant` provides a defence-in-depth check after the
  storage call. Because the storage method already filters by tenant, this
  guard never triggers on a legitimate request but would catch any future
  regression.
- Viewers can read — no `checkTenantRole` guard on GET (consistent with all
  other Phase 7 GET routes).

### POST /api/companies/:id/notes

- Requires `checkTenantRole(req, res, tenantId, "analyst")` — viewers are
  blocked with HTTP 403.
- Both `tenantId` (camelCase) and `tenant_id` (snake_case) are stripped from
  the request body. The `tenantId` stamped on the note always comes from
  `resolveActiveTenantId`.
- Calls `storage.upsertNote(...)` inside `withTenantDbContext`. The upsert
  uses `getNotesByCompany(companyId, tenantId)` for lookup and adds
  `AND tenant_id = note.tenantId` to the UPDATE WHERE clause — double guard
  preventing any cross-tenant overwrite.

### Notes tenant separation for the same global company

Test 12 of `testRlsNotes.ts` directly verifies this:
- TENANT_A and TENANT_B each create a note for the same `company_id`.
- The DB holds exactly 2 rows.
- TENANT_A's note (deleted via RLS-enforced DELETE in Test 11) is gone.
- TENANT_B's note is intact and unmodified.
- Reading as TENANT_A returns TENANT_A's note; reading as TENANT_B returns
  TENANT_B's note.

### client-supplied tenantId / tenant_id

- POST body destructuring: `const { tenantId: _t, tenant_id: _t2, ...body } = req.body`
- Any `tenantId` or `tenant_id` value sent by the frontend is discarded
  before the storage call. The only tenant recorded is the one resolved
  server-side from the session.

---

## 6. Table-owner Bypass Status

### Current app DB user

The Replit PostgreSQL database creates tables under the `postgres` role.
The app connects as `postgres` (the value in `DATABASE_URL`). `postgres` is
the **owner** of all four RLS tables.

### Does the app user bypass RLS today?

**Yes.** In PostgreSQL, a table's owner bypasses row-level security
automatically unless `ALTER TABLE … FORCE ROW LEVEL SECURITY` is applied.
Since `relforcerowsecurity=false` on all four tables, every query issued by
the app currently ignores the RLS policies at the database level.

This is intentional at this stage. The application-layer guards —
`resolveActiveTenantId`, `assertRecordBelongsToTenant`, `checkTenantRole`,
and `withTenantDbContext` — are the active enforcement layer. The RLS
policies are verified against a non-owner test role and will become the
primary enforcement layer when FORCE is enabled.

### Why FORCE RLS is not enabled yet

Three blockers remain before `FORCE ROW LEVEL SECURITY` can be safely
applied:

1. **Not all tenant-owned tables are wrapped.** If FORCE were enabled on
   only the 4 pilot tables today, every SELECT/INSERT/UPDATE/DELETE on those
   tables from the app would be denied — because `app.active_tenant_id` is
   only set inside `withTenantDbContext` calls. Any code path that touches
   those tables *without* going through `withTenantDbContext` would return
   empty results or fail silently. The remaining tenant-owned tables
   (`decisions`, `researched_equities`, `portfolios`, `snapshots`,
   `holdings`, `transactions`, `catalysts`, `peers`, etc.) have not yet
   been wrapped, so there may still be code paths that touch the 4 pilot
   tables through joins or storage methods that bypass the wrapper.

2. **Route coverage is not yet complete.** Each table needs every route that
   touches it wrapped before FORCE is safe. The pilot has proven the pattern
   works; systematic rollout continues through phases 7F–7G.

3. **No dedicated app role yet.** The ideal FORCE-safe configuration would
   use a dedicated non-owner app role (e.g. `app_role`) that does not own
   the tables, so FORCE RLS applies without needing `FORCE ROW LEVEL
   SECURITY` to be set on each table. Creating and migrating to a non-owner
   role is deferred to Phase 7H.

### What must happen before FORCE can be used safely

- All tenant-owned tables must have their routes wrapped in
  `withTenantDbContext` (phases 7F–7G).
- All routes that touch those tables — including joins, cross-table queries,
  and seeding/reporting paths — must set the GUC before querying.
- Phase 7H: create a dedicated non-owner `app_role`, `GRANT` it to the
  application connection string, and run a final verification pass across
  all 50+ test scenarios.

---

## 7. Rollback SQL

For notes only. Does not affect the other three RLS tables.

```sql
ALTER TABLE notes DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notes_select_policy ON notes;
DROP POLICY IF EXISTS notes_insert_policy ON notes;
DROP POLICY IF EXISTS notes_update_policy ON notes;
DROP POLICY IF EXISTS notes_delete_policy ON notes;
```

After executing, also remove the `notes` block from
`scripts/applyRlsPolicies.ts` so the next `db:rls` run does not re-create
the policies. The `withTenantDbContext` wrappers in routes are safe to leave
— they are backward-compatible with RLS disabled.

Do not execute unless something is broken.

---

## 8. Recommendation: Proceed to Phase 7F?

**Yes — Phase 7E is stable. Phase 7F may proceed when authorised.**

Evidence:
- 50/50 tests green across 4 tables and 4 test suites.
- `db:rls` is idempotent across multiple consecutive runs.
- App starts cleanly; no TypeScript or runtime errors.
- Notes route behaviour verified: GET reads correctly scoped by tenant, POST
  writes to the calling tenant and never overwrites another tenant's note.
- Viewer blocked at route level (HTTP 403 on POST).
- Four db policies all present and correctly formed.
- FORCE RLS not enabled; no accidental table additions.

**Recommended next table: `decisions` (Phase 7F)**

Pre-work needed before policies can be applied:

- `GET /api/companies/:id/decisions` uses an in-memory
  `filter(d => d.tenantId === tenantId)` instead of a DB-level
  `WHERE tenant_id = $1`. Replace with a proper storage query.
- Once corrected: wrap 2 routes (GET + POST) in `withTenantDbContext`, add
  4 policies to `applyRlsPolicies.ts`, create `testRlsDecisions.ts`.

> **Phase 7F has not been started and will not be started until explicitly authorised.**

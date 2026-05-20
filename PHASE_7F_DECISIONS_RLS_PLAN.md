# Phase 7F — Decisions RLS Plan

**Date:** 2026-05-20
**Status:** PLANNING ONLY — no code changed, no policies created
**Preceding state:** 4 tables have RLS enabled (goals, notes, rebalance_targets, watchlist). 50/50 tests passing.

---

## 1. Decisions Table Analysis

### Schema

```
id                       varchar    NOT NULL  DEFAULT gen_random_uuid()
company_id               varchar    nullable
company_name             text       nullable
decision_type            text       NOT NULL
rationale                text       NOT NULL
confidence               integer    NOT NULL
sizing                   text       nullable
what_would_make_me_wrong text       nullable
review_date              text       nullable
outcome_notes            text       nullable
created_at               timestamp  NOT NULL  DEFAULT now()
user_id                  varchar    nullable
tenant_id                varchar    NOT NULL          ← non-nullable ✓
```

### Row counts

```
total rows:       0
null tenant_id:   0
```

No legacy data. Every row (when inserted) will have a `tenant_id`.

### Indexes

```
decisions_pkey            UNIQUE btree (id)
idx_decisions_tenant_id   btree  (tenant_id)
idx_decisions_tenant_user btree  (tenant_id, user_id)
```

`idx_decisions_tenant_id` directly supports the RLS SELECT policy
`tenant_id = current_app_tenant_id()`. No composite `(tenant_id, company_id)`
index exists — one will need to be added if `getDecisionsByCompany` is
updated to filter by both columns (see pre-work below).

### FK constraints

```
decisions_company_id_companies_id_fk → companies(id)
decisions_tenant_id_tenants_id_fk   → tenants(id)
```

---

## 2. Route and Storage Analysis

### Storage methods (server/storage.ts)

| Method | Signature | Tenant-scoped? |
|---|---|---|
| `getDecisions` | `(userId?, tenantId?)` | ✓ YES — `WHERE tenant_id = $1` when `tenantId` provided |
| `getDecisionsByCompany` | `(companyId)` | ✗ NO — `WHERE company_id = $1` only; no tenant filter |
| `getDecision` | `(id)` | ✗ NO — `WHERE id = $1` only (used for pre-check in PATCH) |
| `createDecision` | `(decision: InsertDecision)` | ✓ caller stamps `tenantId` |
| `updateDecision` | `(id, data)` | ✗ NO — `WHERE id = $1` (but route checks `assertRecordBelongsToTenant` first) |

`getDecisions` is already DB-scoped when `tenantId` is provided.
`getDecisionsByCompany` is the only method with a correctness bug (see §3).

### Routes (server/routes.ts)

#### `GET /api/decisions` — line 2140

```typescript
app.get("/api/decisions", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const data = await storage.getDecisions(undefined, tenantId);
  res.json(data);
});
```

- Resolves tenant ✓
- Storage call already DB-filtered by `tenant_id` ✓
- Missing: `withTenantDbContext` wrapper (needed for FORCE RLS phase)
- Missing: no `checkTenantRole` guard (consistent with other GET routes — viewers can read)

#### `GET /api/companies/:id/decisions` — line 2146 ← **IN-MEMORY FILTER BUG**

```typescript
app.get("/api/companies/:id/decisions", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const all = await storage.getDecisionsByCompany(param(req, "id"));
  const data = all.filter(d => !d.tenantId || d.tenantId === tenantId);
  res.json(data);
});
```

- Resolves tenant ✓
- `getDecisionsByCompany` fetches **all decisions for that company across all tenants** → then filters in JavaScript ✗
- See §3 for why this is a correctness problem.

#### `POST /api/decisions` — line 2153

```typescript
app.post("/api/decisions", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const { tenantId: _t, ...body } = req.body;
  const created = await storage.createDecision({ ...body, userId: getUserId(req), tenantId });
  res.json(created);
});
```

- Resolves tenant ✓
- Role guard ✓ (analyst+)
- Strips `tenantId` (camelCase) from body ✓
- Missing: does NOT strip `tenant_id` (snake_case) from body ← minor gap (consistent with fixing pattern from Phase 7D/7E)
- Missing: `withTenantDbContext` wrapper
- Missing: `userId` extracted before spread (style consistency)

#### `PATCH /api/decisions/:id` — line 2161

```typescript
app.patch("/api/decisions/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const existing = await storage.getDecision(id);
  if (!existing) { res.status(404).json({ message: "Not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  const { tenantId: _t, ...body } = req.body;
  const updated = await storage.updateDecision(id, body);
  res.json(updated);
});
```

- Resolves tenant ✓
- Role guard ✓ (analyst+)
- `assertRecordBelongsToTenant` pre-check ✓ (done outside `withTenantDbContext`, matching watchlist/notes pattern)
- Missing: `withTenantDbContext` wrapping the `updateDecision` call
- Missing: does NOT strip `tenant_id` (snake_case)
- No DELETE route exists.

### Ancillary call — dashboard route (line 2929)

```typescript
const pendingDecisions = (await storage.getDecisions(undefined, tenantId))
  .filter(d => d.reviewDate && new Date(d.reviewDate) <= new Date());
```

This is inside a larger dashboard summary route. `getDecisions(undefined, tenantId)` already filters at DB level, so no correctness issue. However, the DB call is not inside a `withTenantDbContext` callback. This call will need to be assessed when Phase 7H (FORCE RLS) is planned — it may require the parent route to also be wrapped, or a separate `withTenantDbContext` for just this call.

---

## 3. In-Memory Filter Issue

### The bug

```typescript
// server/routes.ts line 2148–2150
const all = await storage.getDecisionsByCompany(param(req, "id"));
const data = all.filter(d => !d.tenantId || d.tenantId === tenantId);
```

```typescript
// server/storage.ts line 618–619
async getDecisionsByCompany(companyId: string): Promise<Decision[]> {
  return db.select().from(decisions).where(eq(decisions.companyId, companyId));
}
```

The storage method issues `WHERE company_id = $1` with no `tenant_id`
clause. This fetches every decision logged by any tenant for that global
company. The JavaScript filter then discards other tenants' rows.

### Why this is not RLS-ready

1. **Unnecessary data transfer.** Fetching and discarding cross-tenant rows
   is inefficient, especially as the `decisions` table grows.

2. **`!d.tenantId` dead branch.** `tenant_id` is `NOT NULL` on the table, so
   `!d.tenantId` is always `false`. The condition silently relies on this
   invariant without enforcing it — a future nullable row would be exposed to
   all tenants.

3. **RLS won't help without the storage fix.** Under FORCE RLS, the DB-level
   policy `tenant_id = current_app_tenant_id()` would restrict
   `getDecisionsByCompany` to returning only the calling tenant's rows
   automatically. But until FORCE is enabled, the app user (postgres, table
   owner) bypasses RLS and the full cross-tenant result set would still be
   returned — relying on the JS filter. Fixing the storage method now makes
   the route correct regardless of whether FORCE RLS is active.

4. **Pattern consistency.** Every other Phase 7 route that reads a tenant
   table uses a DB-level tenant filter. The in-memory filter is the only
   exception.

### Required fix

```typescript
// storage.ts — change signature and implementation
async getDecisionsByCompany(companyId: string, tenantId: string): Promise<Decision[]> {
  return db.select().from(decisions)
    .where(and(eq(decisions.companyId, companyId), eq(decisions.tenantId, tenantId)))
    .orderBy(desc(decisions.createdAt));
}
```

```typescript
// routes.ts — remove in-memory filter, pass tenantId to storage
app.get("/api/companies/:id/decisions", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const userId = getUserId(req);
  const data = await withTenantDbContext(userId, tenantId, async () => {
    return storage.getDecisionsByCompany(param(req, "id"), tenantId);
  });
  res.json(data);
});
```

Note: making `tenantId` required (not optional) in `getDecisionsByCompany`
is safe — there is only one call site and both `tenant_id` and `company_id`
are always known in the route context. No backward-compatibility concern.

A composite index `(tenant_id, company_id)` would make this query optimal.
The existing `idx_decisions_tenant_id` partially covers it; the composite
would be a minor addition if query volume on `getDecisionsByCompany` grows.

---

## 4. Comparison with researched_equities

| Factor | decisions | researched_equities |
|---|---|---|
| `tenant_id NOT NULL` | ✓ | ✓ |
| Row count | 0 | 0 |
| Null tenant_id rows | 0 | 0 |
| Routes exposed | 4 (GET ×2, POST, PATCH) | **0 — no routes in routes.ts** |
| In-memory filter bug | Yes — 1 route | N/A |
| Storage pre-work needed | Yes — 1 method | Unknown (no routes yet) |
| Schema complexity | Simple | Unknown |

`researched_equities` has no routes and no storage methods surfaced via the
API. It cannot be an RLS expansion candidate until routes are built for it.
`decisions` is the correct next candidate.

---

## 5. Pre-work Required Before Enabling RLS

Yes — one storage-method fix is needed before policies can be safely applied.

### Pre-work tasks

**P1. Fix `getDecisionsByCompany` (storage.ts)**
- Add `tenantId: string` as a required second parameter.
- Change `WHERE company_id = $1` to `WHERE company_id = $1 AND tenant_id = $2`.
- Update the interface declaration on line 121.

**P2. Fix `GET /api/companies/:id/decisions` (routes.ts)**
- Pass `tenantId` to `getDecisionsByCompany`.
- Remove the in-memory `filter(...)` call.
- Wrap in `withTenantDbContext`.

**P3. Wrap remaining routes in `withTenantDbContext`**
- `GET /api/decisions`
- `POST /api/decisions` (also strip `tenant_id` snake_case, extract `userId` before spread)
- `PATCH /api/decisions/:id` (wrap only `updateDecision`; pre-checks remain outside)

**P4. Create `scripts/testDecisionsTenantIsolation.ts`**
- Verify two tenants can each create a decision for the same global company.
- Verify `getDecisionsByCompany(companyId, tenantA)` returns only TENANT_A's decision.
- Verify `getDecisionsByCompany(companyId, tenantB)` returns only TENANT_B's decision.
- Verify TENANT_B's write cannot overwrite TENANT_A's decisions.
- Clean up test data.

These pre-work steps are equivalent to the Phase 7E pre-work for notes, and
should be executed as "Phase 7F pre-work" before enabling RLS on decisions.

---

## 6. Draft SQL Policies (do not apply yet)

```sql
-- Phase 7F — decisions RLS policies (DRAFT — not yet applied)

DROP POLICY IF EXISTS decisions_select_policy ON decisions;
DROP POLICY IF EXISTS decisions_insert_policy ON decisions;
DROP POLICY IF EXISTS decisions_update_policy ON decisions;
DROP POLICY IF EXISTS decisions_delete_policy ON decisions;

CREATE POLICY decisions_select_policy ON decisions
  FOR SELECT
  USING (tenant_id = current_app_tenant_id());

CREATE POLICY decisions_insert_policy ON decisions
  FOR INSERT
  WITH CHECK (tenant_id = current_app_tenant_id());

CREATE POLICY decisions_update_policy ON decisions
  FOR UPDATE
  USING  (tenant_id = current_app_tenant_id())
  WITH CHECK (tenant_id = current_app_tenant_id());

CREATE POLICY decisions_delete_policy ON decisions
  FOR DELETE
  USING (tenant_id = current_app_tenant_id());

ALTER TABLE decisions ENABLE ROW LEVEL SECURITY;
```

`decisions_delete_policy` is included for completeness even though no
DELETE route exists. All four policies use `current_app_tenant_id()` —
the same helper function already in place from Phase 7B.

When applied, these will be added as the 5th block in
`scripts/applyRlsPolicies.ts`, after the `notes` block. The startup log
will then read:

```
[rls] rebalance_targets: 4 policies applied, RLS enabled
[rls] goals:             4 policies applied, RLS enabled
[rls] watchlist:         4 policies applied, RLS enabled
[rls] notes:             4 policies applied, RLS enabled
[rls] decisions:         4 policies applied, RLS enabled   ← new
[rls] All RLS policies applied successfully.
```

---

## 7. Route Wrapping Plan

### `GET /api/decisions`

| | Before | After |
|---|---|---|
| Storage call | `storage.getDecisions(undefined, tenantId)` | same, inside `withTenantDbContext` |
| `userId` extracted | no (not needed — no userId arg) | yes — needed by `withTenantDbContext` |
| Response shape | `Decision[]` | unchanged |
| Risk | none | none — already DB-filtered |

```typescript
// After
app.get("/api/decisions", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const userId = getUserId(req);
  const data = await withTenantDbContext(userId, tenantId, async () => {
    return storage.getDecisions(undefined, tenantId);
  });
  res.json(data);
});
```

### `GET /api/companies/:id/decisions`

| | Before | After |
|---|---|---|
| Storage call | `getDecisionsByCompany(companyId)` | `getDecisionsByCompany(companyId, tenantId)` |
| In-memory filter | `all.filter(d => !d.tenantId ∣∣ d.tenantId === tenantId)` | **removed** |
| `withTenantDbContext` | no | yes |
| Response shape | `Decision[]` | unchanged — same rows, now DB-filtered |
| Risk | low — in-memory filter was already correct for `NOT NULL` column | none |

```typescript
// After
app.get("/api/companies/:id/decisions", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const userId = getUserId(req);
  const data = await withTenantDbContext(userId, tenantId, async () => {
    return storage.getDecisionsByCompany(param(req, "id"), tenantId);
  });
  res.json(data);
});
```

### `POST /api/decisions`

| | Before | After |
|---|---|---|
| Body stripping | `tenantId` camelCase only | also `tenant_id` snake_case |
| `userId` | `getUserId(req)` inline in spread | extracted to named `userId` before spread |
| `withTenantDbContext` | no | yes — wraps `createDecision` |
| Response shape | single `Decision` | unchanged |
| Risk | none | none |

```typescript
// After
app.post("/api/decisions", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const userId = getUserId(req);
  const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
  const created = await withTenantDbContext(userId, tenantId, async () => {
    return storage.createDecision({ ...body, userId, tenantId });
  });
  res.json(created);
});
```

### `PATCH /api/decisions/:id`

| | Before | After |
|---|---|---|
| Pre-checks (`getDecision`, `assertRecordBelongsToTenant`) | outside (correct — no context needed) | unchanged — remain outside |
| `updateDecision` | bare call | inside `withTenantDbContext` |
| Body stripping | `tenantId` camelCase only | also `tenant_id` snake_case |
| Response shape | single `Decision` | unchanged |
| Risk | none | none |

```typescript
// After
app.patch("/api/decisions/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const userId = getUserId(req);
  const existing = await storage.getDecision(id);
  if (!existing) { res.status(404).json({ message: "Not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
  const updated = await withTenantDbContext(userId, tenantId, async () => {
    return storage.updateDecision(id, body);
  });
  res.json(updated);
});
```

### Ancillary — dashboard route (line 2929)

```typescript
const pendingDecisions = (await storage.getDecisions(undefined, tenantId))
  .filter(d => d.reviewDate && new Date(d.reviewDate) <= new Date());
```

`getDecisions(undefined, tenantId)` is already DB-filtered and correct.
The dashboard route presumably resolves `tenantId` from `resolveActiveTenantId`.
The call is not inside `withTenantDbContext`, meaning the GUC is not set.
This is acceptable for now (app user bypasses RLS). When Phase 7H
(FORCE RLS) is planned, this call will need a `withTenantDbContext` wrapper
or the parent route will need wrapping if it touches other RLS tables.

**This call does not need to be addressed in Phase 7F.**

---

## 8. Test Plan — `scripts/testRlsDecisions.ts`

### Pre-work test — `scripts/testDecisionsTenantIsolation.ts`

Runs before RLS is enabled. Verifies storage-layer correctness:

1. TENANT_A creates a decision for company X.
2. TENANT_B creates a different decision for the same company X.
3. `getDecisionsByCompany(companyId, TENANT_A)` returns only TENANT_A's decision.
4. `getDecisionsByCompany(companyId, TENANT_B)` returns only TENANT_B's decision.
5. `getDecisionsByCompany(companyId, FAKE_TENANT)` returns 0 rows.
6. `getDecisions(undefined, TENANT_A)` returns only TENANT_A's decision.
7. Direct DB query confirms exactly 2 rows for company X.
8. Cleanup.

### Full RLS test — `scripts/testRlsDecisions.ts`

Follows the identical 12–13 scenario structure used in Phases 7B–7E:

| # | Scenario |
|---|---|
| 1 | RLS enabled on exactly 5 tables: goals, decisions, notes, rebalance_targets, watchlist |
| 2 | All 4 decisions policies exist (SELECT / INSERT / UPDATE / DELETE) |
| 3 | INSERT via app user (table owner bypasses RLS) — 2 rows, one per tenant |
| 4 | Non-owner: SELECT without tenant context → 0 rows |
| 5 | Non-owner: SELECT with correct tenant context → own rows only |
| 6 | Non-owner: SELECT with wrong tenant context → 0 rows |
| 7 | Non-owner: INSERT with mismatched tenant_id → rejected (policy violation) |
| 8 | Non-owner: UPDATE own-tenant row → succeeds |
| 9 | Non-owner: UPDATE cross-tenant row → 0 rows affected |
| 10 | Non-owner: DELETE cross-tenant row → 0 rows affected |
| 11 | Non-owner: DELETE own-tenant row → 1 row affected (cleanup) |
| 12 | Two tenants — separate decisions for same global company X confirmed |
| 13 | Context does not leak after transaction ends |

Test role: `rls_test_role_phase7f` (created, granted, dropped at cleanup).
Uses `SAVEPOINT sp7` before the expected-failing INSERT in Test 7 (same
pattern as `testRlsNotes.ts` after the savepoint-ordering fix).
Inserts temporary TENANT_B row into `tenants` and a temporary `companies`
row (no unique constraint on ticker, so pre-clean + fresh insert).

---

## 9. Rollback SQL

For decisions only. Does not affect the other four RLS tables.

```sql
ALTER TABLE decisions DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS decisions_select_policy ON decisions;
DROP POLICY IF EXISTS decisions_insert_policy ON decisions;
DROP POLICY IF EXISTS decisions_update_policy ON decisions;
DROP POLICY IF EXISTS decisions_delete_policy ON decisions;
```

After executing, remove the `decisions` block from
`scripts/applyRlsPolicies.ts`. The `withTenantDbContext` wrappers in routes
are backward-compatible with RLS disabled and can remain. The storage method
signature change (`getDecisionsByCompany(companyId, tenantId)`) is also
safe to leave — no other callers.

---

## 10. Recommendation

**Do pre-work first, then enable RLS. Do not skip pre-work.**

Unlike `watchlist` (which had no correctness bug) and `notes` (where pre-work
was done as a separate phase), decisions has one in-memory filter that must
be moved to the DB layer before policies are applied. The consequence of
skipping it would be:

- Under the current app-user-bypass-RLS state: the route already
  accidentally returns the correct data (because `tenant_id NOT NULL`
  makes `!d.tenantId` always false). So the visible behaviour is correct
  today.
- After FORCE RLS (Phase 7H): the RLS policy on `getDecisionsByCompany`
  would automatically restrict the result set by tenant at the DB layer.
  The in-memory filter would become a no-op rather than a bug. But it
  would leave dead code.
- The real value of fixing it now: consistency, removing the dead
  `!d.tenantId` branch, and making the intent explicit in the storage layer
  rather than the route layer.

**Recommended Phase 7F sequence:**

1. **Phase 7F pre-work** (storage + route fixes + isolation test) — exact
   analogue of Phase 7E pre-work
2. **Phase 7F full** (wrap all 4 routes, add policies, create RLS test,
   run 50+12 = 62 combined tests)

Both can be authorised in sequence or together. Recommend authorising
pre-work first so the isolation test confirms correctness before policies
are enabled.

> **Phase 7F pre-work and Phase 7F RLS implementation have not been started and will not be started until explicitly authorised.**

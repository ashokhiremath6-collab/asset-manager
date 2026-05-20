# Phase 7F pre-work — decisions tenant isolation

**Date:** 2026-05-20
**Status:** COMPLETE — 9/9 tests passed
**RLS enabled on decisions:** NO — this is storage/route correctness only
**RLS table count unchanged:** 4 (goals, notes, rebalance_targets, watchlist)

---

## Problem (identified in PHASE_7F_DECISIONS_RLS_PLAN.md)

`decisions` is a tenant-owned table attached to global `companies`. Before
this work, `GET /api/companies/:id/decisions` fetched all tenants' decisions
for a company and discarded cross-tenant rows in JavaScript:

```typescript
// routes.ts — before
const all = await storage.getDecisionsByCompany(param(req, "id"));
const data = all.filter(d => !d.tenantId || d.tenantId === tenantId);
```

```typescript
// storage.ts — before
async getDecisionsByCompany(companyId: string): Promise<Decision[]> {
  return db.select().from(decisions)
    .where(eq(decisions.companyId, companyId))        // ← no tenant filter
    .orderBy(desc(decisions.createdAt));
}
```

Two problems:
1. The storage method fetched every tenant's decisions for a company before
   the route discarded the cross-tenant rows. Unnecessary cross-tenant data
   transfer; not RLS-ready.
2. The `!d.tenantId` branch was dead code — `tenant_id NOT NULL` means it
   is always `false`. It silently relied on a schema invariant rather than
   enforcing it in the query.

Additionally, the four routes were not wrapped in `withTenantDbContext`
(the GUC was never set), and `POST`/`PATCH` did not strip `tenant_id`
(snake_case) from the request body.

---

## Files Changed

| File | Change |
|---|---|
| `server/storage.ts` | Interface + `getDecisionsByCompany` implementation — `tenantId` now required, `AND tenant_id = $2` added |
| `server/routes.ts` | All 4 decisions routes rewritten: `withTenantDbContext` wrappers, `userId` extracted, snake_case body stripping, in-memory filter removed |
| `scripts/testDecisionsTenantIsolation.ts` | New — 9-scenario storage-layer isolation test |
| `MULTI_TENANT_PHASE_7F_DECISIONS_PREWORK.md` | This document |

---

## Storage Changes

### Interface (`server/storage.ts` line 124)

```typescript
// Before
getDecisionsByCompany(companyId: string): Promise<Decision[]>;

// After
getDecisionsByCompany(companyId: string, tenantId: string): Promise<Decision[]>;
```

`tenantId` is now **required** (not optional). There is exactly one call
site and `tenantId` is always available there. This prevents future callers
from accidentally omitting the tenant filter.

### `getDecisionsByCompany` implementation

```typescript
// Before
async getDecisionsByCompany(companyId: string): Promise<Decision[]> {
  return db.select().from(decisions)
    .where(eq(decisions.companyId, companyId))
    .orderBy(desc(decisions.createdAt));
}

// After
async getDecisionsByCompany(companyId: string, tenantId: string): Promise<Decision[]> {
  return db.select().from(decisions)
    .where(and(eq(decisions.companyId, companyId), eq(decisions.tenantId, tenantId)))
    .orderBy(desc(decisions.createdAt));
}
```

The composite condition `company_id = $1 AND tenant_id = $2` is covered by
the existing `idx_decisions_tenant_id` index on `(tenant_id)`. A composite
`(tenant_id, company_id)` index would be marginally more efficient if
query volume grows, but is not required for correctness.

`getDecisions`, `getDecision`, `createDecision`, and `updateDecision` are
unchanged — they were already correct or have route-level guards.

---

## Route Changes

### GET /api/decisions

```typescript
// Before
const data = await storage.getDecisions(undefined, tenantId);

// After
const userId = getUserId(req);
const data = await withTenantDbContext(userId, tenantId, async () => {
  return storage.getDecisions(undefined, tenantId);
});
```

`getDecisions(undefined, tenantId)` was already DB-filtered; only the
`withTenantDbContext` wrapper and `userId` extraction are new.

### GET /api/companies/:id/decisions

```typescript
// Before
const all = await storage.getDecisionsByCompany(param(req, "id"));
const data = all.filter(d => !d.tenantId || d.tenantId === tenantId);

// After
const userId = getUserId(req);
const data = await withTenantDbContext(userId, tenantId, async () => {
  return storage.getDecisionsByCompany(param(req, "id"), tenantId);
});
```

In-memory filter **removed**. DB now returns only the calling tenant's
decisions for the company. Response shape unchanged (`Decision[]`).

### POST /api/decisions

```typescript
// Before
const { tenantId: _t, ...body } = req.body;
const created = await storage.createDecision({ ...body, userId: getUserId(req), tenantId });

// After
const userId = getUserId(req);
const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
const created = await withTenantDbContext(userId, tenantId, async () => {
  return storage.createDecision({ ...body, userId, tenantId });
});
```

Added: snake_case `tenant_id` stripping, `userId` extracted before spread,
`withTenantDbContext` wrapper.

### PATCH /api/decisions/:id

```typescript
// Before
const existing = await storage.getDecision(id);
if (!existing) { res.status(404).json({ message: "Not found" }); return; }
if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
const { tenantId: _t, ...body } = req.body;
const updated = await storage.updateDecision(id, body);

// After
const userId = getUserId(req);
const existing = await storage.getDecision(id);
if (!existing) { res.status(404).json({ message: "Not found" }); return; }
if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
const updated = await withTenantDbContext(userId, tenantId, async () => {
  return storage.updateDecision(id, body);
});
```

Pre-checks (`getDecision`, `assertRecordBelongsToTenant`) remain outside the
`withTenantDbContext` callback — consistent with the watchlist and notes
PATCH/DELETE pattern. Added: `userId` extraction, snake_case stripping,
`withTenantDbContext` wrapping of `updateDecision`.

### Route guard matrix

| Route | resolveActiveTenantId | checkTenantRole("analyst") | assertRecordBelongsToTenant | withTenantDbContext |
|---|---|---|---|---|
| `GET /api/decisions` | ✓ | — (viewers can read) | — | ✓ |
| `GET /api/companies/:id/decisions` | ✓ | — (viewers can read) | — | ✓ |
| `POST /api/decisions` | ✓ | ✓ | — (tenantId stamped server-side) | ✓ |
| `PATCH /api/decisions/:id` | ✓ | ✓ | ✓ | ✓ |

---

## Test Script — `scripts/testDecisionsTenantIsolation.ts`

Directly invokes the corrected storage methods (copied logic) against the
live database. Uses two tenants:

- **TENANT_A:** `48066410-fa26-4e61-b448-fb1cb7b7349c` (Default Workspace —
  already exists).
- **TENANT_B:** `00000000-0000-0000-0000-000000000004` — inserted as a
  temporary row in `tenants` (required for FK), deleted at cleanup.
- **FAKE_TENANT:** `00000000-0000-0000-0000-000000000001` — never inserted;
  used to verify 0-row isolation.

A temporary company (`ticker = 'RLS_DEC_7F'`) is created and deleted.

### Test Results

```
$ npx tsx scripts/testDecisionsTenantIsolation.ts

=== Phase 7F pre-work — decisions tenant isolation ===

  setup  TENANT_B ensured: id=00000000-0000-0000-0000-000000000004
  setup  Test company id=0bb04a5d-c62e-4ada-b3e8-447d51e38adb
  setup  Cleared prior test decisions

Test 1: TENANT_A creates a decision for company X
  PASS  TENANT_A decision created: id=beff7323-…, rationale="TENANT_A_RATIONALE"

Test 2: TENANT_B creates a different decision for the same company X
  PASS  TENANT_B decision created as SEPARATE row: id=015e0ac6-…, rationale="TENANT_B_RATIONALE"

Test 3: getDecisionsByCompany(companyId, TENANT_A) → only TENANT_A's decision
  PASS  TENANT_A reads correct decision: id=beff7323-…, rationale="TENANT_A_RATIONALE"

Test 4: getDecisionsByCompany(companyId, TENANT_B) → only TENANT_B's decision
  PASS  TENANT_B reads correct decision: id=015e0ac6-…, rationale="TENANT_B_RATIONALE"

Test 5: getDecisionsByCompany(companyId, FAKE_TENANT) → 0 rows
  PASS  FAKE_TENANT read returned 0 rows (correct isolation)

Test 6: getDecisions(TENANT_A) → only TENANT_A's decisions across all companies
  PASS  getDecisions(TENANT_A) returns TENANT_A's decision; TENANT_B's is absent

Test 7: getDecisions(TENANT_B) → only TENANT_B's decisions across all companies
  PASS  getDecisions(TENANT_B) returns TENANT_B's decision; TENANT_A's is absent

Test 8: TENANT_A and TENANT_B decisions are distinct rows — no ID overlap
  PASS  Distinct IDs confirmed — updateDecision on B cannot affect A

Test 9: DB query confirms exactly 2 rows for company X (one per tenant)
  PASS  Exactly 2 decision rows for company X
         tenant_id=00000000… rationale="TENANT_B_RATIONALE"
         tenant_id=48066410… rationale="TENANT_A_RATIONALE"

  cleanup  Removing test decisions, company, and TENANT_B...
  cleanup  Done

=== Test run complete ===
All 9 tests PASSED.
```

---

## Confirmation: RLS NOT enabled on decisions

```sql
SELECT relname, relrowsecurity, relforcerowsecurity
FROM pg_class WHERE relname = 'decisions' AND relkind = 'r';

 relname   | relrowsecurity | relforcerowsecurity
-----------+----------------+---------------------
 decisions | f              | f
```

`pg_tables WHERE rowsecurity=true` still returns exactly:
`goals, notes, rebalance_targets, watchlist`

`applyRlsPolicies.ts` was not modified. Startup `db:rls` output unchanged:

```
[rls] rebalance_targets: 4 policies applied, RLS enabled
[rls] goals:             4 policies applied, RLS enabled
[rls] watchlist:         4 policies applied, RLS enabled
[rls] notes:             4 policies applied, RLS enabled
[rls] All RLS policies applied successfully.
```

---

## Is decisions now ready for RLS?

**Yes — the application/storage layer is tenant-correct.**

The blocker identified in `PHASE_7F_DECISIONS_RLS_PLAN.md` is resolved:

| Blocker | Resolution |
|---|---|
| `getDecisionsByCompany` fetched all tenants' decisions then JS-filtered | Now issues `WHERE company_id = $1 AND tenant_id = $2` at DB level |
| In-memory `filter(d => !d.tenantId ∥ d.tenantId === tenantId)` in route | Removed entirely |
| `POST`/`PATCH` did not strip snake_case `tenant_id` from body | Both now strip `tenant_id` alongside `tenantId` |
| No `withTenantDbContext` wrapper on any of the 4 routes | All 4 routes now wrapped |

`decisions` has the required `tenant_id NOT NULL` column, indexes
`idx_decisions_tenant_id` and `idx_decisions_tenant_user`, and now
tenant-correct storage + routes.

Adding the 4 RLS policies and `ENABLE ROW LEVEL SECURITY` to
`applyRlsPolicies.ts` (following the established pattern from phases 7B–7E)
would be the entire Phase 7F RLS implementation. That step will not be taken
until explicitly authorised.

---

## No concerns

- Response shape is unchanged — all routes return the same `Decision` /
  `Decision[]` types.
- No schema changes, no migration needed.
- No UI changes.
- `getDecisionsByCompany` now takes `tenantId` as a **required** parameter.
  There is exactly one call site in routes.ts; no other callers exist.
- The ancillary `getDecisions(undefined, tenantId)` call at line 2929
  (inside the dashboard summary route) is already DB-filtered by `tenantId`
  and was not modified. It will be assessed during Phase 7H (FORCE RLS)
  planning when all routes that touch RLS tables need GUC-setting wrappers.

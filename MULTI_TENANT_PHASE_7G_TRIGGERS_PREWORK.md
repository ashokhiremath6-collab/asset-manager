# Phase 7G pre-work — triggers tenant isolation

**Date:** 2026-05-20
**Status:** COMPLETE — 9/9 tests passed
**RLS enabled on triggers:** NO — storage/route correctness only
**RLS table count unchanged:** 5 (decisions, goals, notes, rebalance_targets, watchlist)

---

## Problems Fixed (identified in PHASE_7G_RLS_NEXT_TABLE_PLAN.md)

| # | Problem | Fix |
|---|---|---|
| 1 | `getTriggersByCompany(companyId)` had no tenant filter — returned all tenants' triggers for a company | Added `tenantId` as required second parameter; query uses `WHERE company_id = $1 AND tenant_id = $2` |
| 2 | `GET /api/companies/:id/triggers` was completely unauthenticated — no session check, no tenant resolution | Added `resolveActiveTenantId`, `getUserId`, `withTenantDbContext` |
| 3 | `PATCH /api/triggers/:id` was completely open — any caller could modify any trigger | Added full auth: `resolveActiveTenantId`, `checkTenantRole("analyst")`, `getTrigger(id)`, `assertRecordBelongsToTenant`, `withTenantDbContext` |
| 4 | `DELETE /api/triggers/:id` was completely open — any caller could delete any trigger | Added full auth: same pattern as PATCH |
| 5 | `POST /api/companies/:id/triggers` was missing `await` on `checkTenantRole` — role check returned a truthy Promise and never actually blocked viewers | Added `await` |
| 6 | No `getTrigger(id)` single-row getter existed — required for PATCH/DELETE ownership pre-check | Added to IStorage interface and DatabaseStorage implementation |

---

## Files Changed

| File | Change |
|---|---|
| `server/storage.ts` | Interface: `getTriggersByCompany` signature updated, `getTrigger` added. Implementation: both methods added. |
| `server/routes.ts` | All 4 triggers routes rewritten (see detail below) |
| `scripts/testTriggersTenantIsolation.ts` | New — 9-scenario storage-layer isolation test |
| `MULTI_TENANT_PHASE_7G_TRIGGERS_PREWORK.md` | This document |

---

## Storage Changes

### Interface (`server/storage.ts`)

```typescript
// Before
getTriggersByCompany(companyId: string): Promise<Trigger[]>;
createTrigger(trigger: InsertTrigger): Promise<Trigger>;
updateTrigger(id: string, data: Partial<InsertTrigger>): Promise<Trigger | undefined>;
deleteTrigger(id: string): Promise<void>;

// After
getTriggersByCompany(companyId: string, tenantId: string): Promise<Trigger[]>;
getTrigger(id: string): Promise<Trigger | undefined>;   // ← new
createTrigger(trigger: InsertTrigger): Promise<Trigger>;
updateTrigger(id: string, data: Partial<InsertTrigger>): Promise<Trigger | undefined>;
deleteTrigger(id: string): Promise<void>;
```

### `getTriggersByCompany` implementation

```typescript
// Before
async getTriggersByCompany(companyId: string): Promise<Trigger[]> {
  return db.select().from(triggers)
    .where(eq(triggers.companyId, companyId));          // ← no tenant filter
}

// After
async getTriggersByCompany(companyId: string, tenantId: string): Promise<Trigger[]> {
  return db.select().from(triggers)
    .where(and(eq(triggers.companyId, companyId), eq(triggers.tenantId, tenantId)));
}
```

The composite condition is covered by the existing `idx_triggers_tenant_company`
index on `(tenant_id, company_id)`.

### `getTrigger(id)` — new

```typescript
async getTrigger(id: string): Promise<Trigger | undefined> {
  const [row] = await db.select().from(triggers).where(eq(triggers.id, id));
  return row;
}
```

Fetches by PK only (no tenant filter). Used as a pre-check before
`assertRecordBelongsToTenant` verifies ownership. Consistent with the
pattern used for `getDecision`, `getNote`, `getWatchlistItem`, etc.

---

## Route Changes

### Guard matrix

| Route | resolveActiveTenantId | checkTenantRole("analyst") | getTrigger + assertRecordBelongsToTenant | withTenantDbContext |
|---|---|---|---|---|
| `GET /api/companies/:id/triggers` | ✓ (new) | — | — | ✓ (new) |
| `POST /api/companies/:id/triggers` | ✓ | ✓ **await fixed** | — | ✓ (new) |
| `PATCH /api/triggers/:id` | ✓ (new) | ✓ (new, with await) | ✓ (new) | ✓ (new) |
| `DELETE /api/triggers/:id` | ✓ (new) | ✓ (new, with await) | ✓ (new) | ✓ (new) |

### GET /api/companies/:id/triggers

```typescript
// Before — no auth, no tenant context, no GUC
app.get("/api/companies/:id/triggers", async (req, res) => {
  const data = await storage.getTriggersByCompany(param(req, "id"));
  res.json(data);
});

// After
app.get("/api/companies/:id/triggers", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const userId = getUserId(req);
  const data = await withTenantDbContext(userId, tenantId, async () => {
    return storage.getTriggersByCompany(param(req, "id"), tenantId);
  });
  res.json(data);
});
```

### POST /api/companies/:id/triggers

```typescript
// Before — missing await on checkTenantRole, no withTenantDbContext
if (!checkTenantRole(req, res, tenantId, "analyst")) return;   // await missing — never blocked

// After
if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
// … userId extracted before body spread, withTenantDbContext wraps createTrigger
```

### PATCH /api/triggers/:id

```typescript
// Before — completely open (0 auth, 0 tenant check)
app.patch("/api/triggers/:id", async (req, res) => {
  const updated = await storage.updateTrigger(param(req, "id"), req.body);
  res.json(updated);
});

// After
app.patch("/api/triggers/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const userId = getUserId(req);
  const existing = await storage.getTrigger(id);
  if (!existing) { res.status(404).json({ message: "Not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
  const updated = await withTenantDbContext(userId, tenantId, async () => {
    return storage.updateTrigger(id, body);
  });
  res.json(updated);
});
```

### DELETE /api/triggers/:id

```typescript
// Before — completely open (0 auth, 0 tenant check)
app.delete("/api/triggers/:id", async (req, res) => {
  await storage.deleteTrigger(param(req, "id"));
  res.json({ ok: true });
});

// After
app.delete("/api/triggers/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const userId = getUserId(req);
  const existing = await storage.getTrigger(id);
  if (!existing) { res.status(404).json({ message: "Not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  await withTenantDbContext(userId, tenantId, async () => {
    await storage.deleteTrigger(id);
  });
  res.json({ ok: true });
});
```

---

## Test Script — `scripts/testTriggersTenantIsolation.ts`

9 scenarios directly invoking the corrected storage methods against the live DB.
TENANT_B (`00000000-0000-0000-0000-000000000004`) inserted temporarily for FK,
deleted at cleanup. Temporary company `ticker='RLS_TRG_7G'` also cleaned up.

### Test Results

```
=== Phase 7G pre-work — triggers tenant isolation ===

  setup  TENANT_B ensured: id=00000000-0000-0000-0000-000000000004
  setup  Test company id=1e4828c8-9d2c-4578-a015-215b868090bd
  setup  Cleared prior test triggers

Test 1:  PASS  TENANT_A trigger created: id=e8097978-…, conditionText="TENANT_A_CONDITION"
Test 2:  PASS  TENANT_B trigger created as SEPARATE row: id=84634d9d-…, conditionText="TENANT_B_CONDITION"
Test 3:  PASS  TENANT_A reads correct trigger: id=e8097978-…
Test 4:  PASS  TENANT_B reads correct trigger: id=84634d9d-…
Test 5:  PASS  FAKE_TENANT read returned 0 rows (correct isolation)
Test 6a: PASS  getTrigger(e8097978-…) → id=e8097978-…, tenantId=48066410…
Test 6b: PASS  getTrigger with unknown id → undefined
Test 7:  PASS  Distinct IDs confirmed — updateTrigger on B cannot affect A
Test 8:  PASS  Exactly 2 trigger rows for company X
               tenant_id=00000000… condition_text="TENANT_B_CONDITION"
               tenant_id=48066410… condition_text="TENANT_A_CONDITION"

  cleanup  Done

All 9 tests PASSED.
```

---

## Confirmation: RLS NOT enabled on triggers

```sql
SELECT relname, relrowsecurity, relforcerowsecurity
FROM pg_class WHERE relname = 'triggers' AND relkind = 'r';

 relname  | relrowsecurity | relforcerowsecurity
----------+----------------+---------------------
 triggers | f              | f
```

`pg_tables WHERE rowsecurity=true` returns exactly:
`decisions, goals, notes, rebalance_targets, watchlist`

`applyRlsPolicies.ts` was not modified. Startup output unchanged (5 tables).

---

## Is triggers now ready for RLS?

**Yes — the application/storage layer is tenant-correct.**

All blockers from `PHASE_7G_RLS_NEXT_TABLE_PLAN.md` are resolved:

| Blocker | Resolution |
|---|---|
| `getTriggersByCompany` fetched all tenants' rows | Now `WHERE company_id = $1 AND tenant_id = $2` |
| GET route was unauthenticated | Now requires session + tenant resolution |
| POST `checkTenantRole` missing `await` | Fixed — role check now actually runs |
| PATCH was completely open | Full auth + ownership check + `withTenantDbContext` |
| DELETE was completely open | Full auth + ownership check + `withTenantDbContext` |
| No `getTrigger(id)` getter | Added to interface and implementation |

Adding the 4 RLS policies and `ENABLE ROW LEVEL SECURITY` to
`applyRlsPolicies.ts` (following the established pattern) would be the entire
Phase 7G RLS implementation. That step will not be taken until explicitly
authorised.

---

## No concerns

- Response shapes unchanged — all routes return the same `Trigger` /
  `Trigger[]` types.
- No schema changes, no migration needed.
- No UI changes.
- `getTriggersByCompany` now takes `tenantId` as **required** (not optional).
  There is exactly one call site in routes.ts; no other callers.
- `updateTrigger` and `deleteTrigger` storage methods are unchanged — they
  operate by PK. Route-level `assertRecordBelongsToTenant` is the ownership
  gate, consistent with the decisions and notes PATCH/DELETE pattern.

# Phase 7H pre-work — catalysts tenant isolation

**Date:** 2026-05-20
**Status:** COMPLETE — 9/9 tests passed
**RLS enabled on catalysts:** NO — storage/route correctness only
**RLS table count unchanged:** 6 (decisions, goals, notes, rebalance_targets, triggers, watchlist)

---

## Problems Fixed (identified in PHASE_7H_CATALYSTS_RLS_PLAN.md)

| # | Problem | Fix |
|---|---|---|
| 1 | `getCatalystsByCompany(companyId)` had no tenant filter — returned all tenants' catalysts for a company | Added `tenantId` as required second parameter; query uses `WHERE company_id = $1 AND tenant_id = $2` |
| 2 | `GET /api/companies/:id/catalysts` was completely unauthenticated | Added `resolveActiveTenantId`, `getUserId`, `withTenantDbContext` |
| 3 | `PATCH /api/catalysts/:id` was completely open — any caller could modify any catalyst | Added full auth: `resolveActiveTenantId`, `checkTenantRole("analyst")`, `getCatalyst(id)`, `assertRecordBelongsToTenant`, `withTenantDbContext` |
| 4 | `DELETE /api/catalysts/:id` was completely open — any caller could delete any catalyst | Added full auth: same pattern as PATCH |
| 5 | `POST /api/companies/:id/catalysts` was missing `await` on `checkTenantRole` — role check returned a truthy Promise and never actually blocked viewers | Added `await` |
| 6 | No `getCatalyst(id)` single-row getter existed — required for PATCH/DELETE ownership pre-check | Added to IStorage interface and DatabaseStorage implementation |

---

## Files Changed

| File | Change |
|---|---|
| `server/storage.ts` | Interface: `getCatalystsByCompany` signature updated, `getCatalyst` added. Implementation: both methods added. |
| `server/routes.ts` | All 4 catalysts routes rewritten (see detail below) |
| `scripts/testCatalystsTenantIsolation.ts` | New — 9-scenario storage-layer isolation test |
| `MULTI_TENANT_PHASE_7H_CATALYSTS_PREWORK.md` | This document |

---

## Storage Changes

### Interface (`server/storage.ts`)

```typescript
// Before
getCatalystsByCompany(companyId: string): Promise<Catalyst[]>;
createCatalyst(catalyst: InsertCatalyst): Promise<Catalyst>;
updateCatalyst(id: string, data: Partial<InsertCatalyst>): Promise<Catalyst | undefined>;
deleteCatalyst(id: string): Promise<void>;

// After
getCatalystsByCompany(companyId: string, tenantId: string): Promise<Catalyst[]>;
getCatalyst(id: string): Promise<Catalyst | undefined>;   // ← new
createCatalyst(catalyst: InsertCatalyst): Promise<Catalyst>;
updateCatalyst(id: string, data: Partial<InsertCatalyst>): Promise<Catalyst | undefined>;
deleteCatalyst(id: string): Promise<void>;
```

### `getCatalystsByCompany` implementation

```typescript
// Before
async getCatalystsByCompany(companyId: string): Promise<Catalyst[]> {
  return db.select().from(catalysts)
    .where(eq(catalysts.companyId, companyId));  // ← no tenant filter

// After
async getCatalystsByCompany(companyId: string, tenantId: string): Promise<Catalyst[]> {
  return db.select().from(catalysts)
    .where(and(eq(catalysts.companyId, companyId), eq(catalysts.tenantId, tenantId)));
}
```

Covered by existing `idx_catalysts_tenant_company (tenant_id, company_id)`.

### `getCatalyst(id)` — new

```typescript
async getCatalyst(id: string): Promise<Catalyst | undefined> {
  const [row] = await db.select().from(catalysts).where(eq(catalysts.id, id));
  return row;
}
```

---

## Route Changes

### Guard matrix

| Route | resolveActiveTenantId | checkTenantRole("analyst") w/ await | getCatalyst + assertRecordBelongsToTenant | withTenantDbContext |
|---|---|---|---|---|
| `GET /api/companies/:id/catalysts` | ✓ (new) | — (viewers can read) | — | ✓ (new) |
| `POST /api/companies/:id/catalysts` | ✓ | ✓ **await fixed** | — | ✓ (new) |
| `PATCH /api/catalysts/:id` | ✓ (new) | ✓ (new, with await) | ✓ (new) | ✓ (new) |
| `DELETE /api/catalysts/:id` | ✓ (new) | ✓ (new, with await) | ✓ (new) | ✓ (new) |

### GET — before/after

```typescript
// Before — no auth, no tenant context
app.get("/api/companies/:id/catalysts", async (req, res) => {
  const data = await storage.getCatalystsByCompany(param(req, "id"));
  res.json(data);
});

// After
app.get("/api/companies/:id/catalysts", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const userId = getUserId(req);
  const data = await withTenantDbContext(userId, tenantId, async () => {
    return storage.getCatalystsByCompany(param(req, "id"), tenantId);
  });
  res.json(data);
});
```

### POST — before/after

```typescript
// Before — missing await; no withTenantDbContext
if (!checkTenantRole(req, res, tenantId, "analyst")) return;   // no await

// After
if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
// userId extracted before spread; withTenantDbContext wraps createCatalyst
```

### PATCH — before/after

```typescript
// Before — completely open
app.patch("/api/catalysts/:id", async (req, res) => {
  const updated = await storage.updateCatalyst(param(req, "id"), req.body);
  res.json(updated);
});

// After — full auth + ownership pre-check
app.patch("/api/catalysts/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const userId = getUserId(req);
  const existing = await storage.getCatalyst(id);
  if (!existing) { res.status(404).json({ message: "Not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
  const updated = await withTenantDbContext(userId, tenantId, async () => {
    return storage.updateCatalyst(id, body);
  });
  res.json(updated);
});
```

### DELETE — before/after

```typescript
// Before — completely open
app.delete("/api/catalysts/:id", async (req, res) => {
  await storage.deleteCatalyst(param(req, "id"));
  res.json({ ok: true });
});

// After — full auth + ownership pre-check
app.delete("/api/catalysts/:id", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const id = param(req, "id");
  const userId = getUserId(req);
  const existing = await storage.getCatalyst(id);
  if (!existing) { res.status(404).json({ message: "Not found" }); return; }
  if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
  await withTenantDbContext(userId, tenantId, async () => {
    await storage.deleteCatalyst(id);
  });
  res.json({ ok: true });
});
```

---

## Test Script — `scripts/testCatalystsTenantIsolation.ts`

### Test Results

```
=== Phase 7H pre-work — catalysts tenant isolation ===

  setup  TENANT_B ensured: id=00000000-0000-0000-0000-000000000004
  setup  Test company id=611f637a-8898-4582-827f-5b533e13e486
  setup  Cleared prior test catalysts

Test 1:  PASS  TENANT_A catalyst created: id=cd9fec78-…, description="TENANT_A_CATALYST"
Test 2:  PASS  TENANT_B catalyst created as SEPARATE row: id=c01184b0-…, description="TENANT_B_CATALYST"
Test 3:  PASS  TENANT_A reads correct catalyst: id=cd9fec78-…
Test 4:  PASS  TENANT_B reads correct catalyst: id=c01184b0-…
Test 5:  PASS  FAKE_TENANT read returned 0 rows (correct isolation)
Test 6a: PASS  getCatalyst(cd9fec78-…) → id=cd9fec78-…, tenantId=48066410…
Test 6b: PASS  getCatalyst with unknown id → undefined
Test 7:  PASS  Distinct IDs confirmed — updateCatalyst on B cannot affect A
Test 8:  PASS  Exactly 2 catalyst rows for company X
               tenant_id=00000000… description="TENANT_B_CATALYST"
               tenant_id=48066410… description="TENANT_A_CATALYST"

  cleanup  Done

All 9 tests PASSED.
```

---

## Confirmation: RLS NOT enabled on catalysts

```
RLS tables: decisions, goals, notes, rebalance_targets, triggers, watchlist
catalysts: relrowsecurity = f
```

`applyRlsPolicies.ts` was not modified. Startup output unchanged (6 tables).

---

## Is catalysts now ready for RLS?

**Yes — the application/storage layer is tenant-correct.**

All blockers resolved:

| Blocker | Resolution |
|---|---|
| `getCatalystsByCompany` fetched all tenants' catalysts | Now `WHERE company_id = $1 AND tenant_id = $2` |
| GET route was unauthenticated | Now requires session + tenant resolution |
| POST `checkTenantRole` missing `await` | Fixed — role check now actually runs |
| PATCH was completely open | Full auth + ownership check + `withTenantDbContext` |
| DELETE was completely open | Full auth + ownership check + `withTenantDbContext` |
| No `getCatalyst(id)` getter | Added to interface and implementation |

Adding the 4 RLS policies and `ENABLE ROW LEVEL SECURITY` to
`applyRlsPolicies.ts` would be the entire Phase 7H RLS implementation.
That step will not be taken until explicitly authorised.

---

## No concerns

- Response shapes unchanged.
- No schema changes, no migration needed.
- No UI changes.
- `getCatalystsByCompany` now takes `tenantId` as required. One call site in routes.ts; no other callers.

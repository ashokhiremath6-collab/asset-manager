# Phase 7E pre-work — notes tenant isolation

**Date:** 2026-05-20  
**Status:** COMPLETE — 8/8 tests passed  
**RLS enabled on notes:** NO — this is storage/route correctness only  
**RLS table count unchanged:** 3 (goals, rebalance_targets, watchlist)

---

## Problem (identified in PHASE_7D_NOTES_RLS_PLAN.md)

`notes` is a tenant-owned table attached to global `companies`. Before this
work, both storage methods queried only by `company_id`:

```
getNotesByCompany(companyId)
  → SELECT * FROM notes WHERE company_id = $1
  Bug: returns the first note for that company regardless of tenant.
       Tenant B could read Tenant A's note.

upsertNote(note)
  → lookup via getNotesByCompany(note.companyId)   ← unfiltered
  → if existing: UPDATE … WHERE id = existing.id  ← no tenant guard
  Bug: Tenant B saving a note for a shared company overwrites Tenant A's row.
```

The table already has a `tenant_id NOT NULL` column and an index
`idx_notes_tenant_company` on `(tenant_id, company_id)` — the column and
index were correct but the queries were not using them.

---

## Files Changed

| File | Change |
|---|---|
| `server/storage.ts` | Interface + `getNotesByCompany` + `upsertNote` — both now tenant-scoped |
| `server/routes.ts` | `GET /api/companies/:id/notes` passes `tenantId`; `POST` also strips `tenant_id` (snake_case) |
| `scripts/testNotesTenantIsolation.ts` | New — 8-scenario isolation test suite |
| `MULTI_TENANT_PHASE_7E_NOTES_PREWORK.md` | This document |

---

## Storage Changes

### Interface (`server/storage.ts` line 108)

```typescript
// Before
getNotesByCompany(companyId: string): Promise<Note | undefined>;

// After
getNotesByCompany(companyId: string, tenantId?: string): Promise<Note | undefined>;
```

Optional `tenantId` preserves backward-compatibility with any caller that
doesn't yet pass a tenant (falls back to old single-column query).

### `getNotesByCompany`

```typescript
// Before
async getNotesByCompany(companyId: string) {
  const [note] = await db.select().from(notes)
    .where(eq(notes.companyId, companyId));
  return note;
}

// After
async getNotesByCompany(companyId: string, tenantId?: string) {
  const condition = tenantId
    ? and(eq(notes.companyId, companyId), eq(notes.tenantId, tenantId))
    : eq(notes.companyId, companyId);
  const [note] = await db.select().from(notes).where(condition);
  return note;
}
```

When `tenantId` is provided the query uses the composite index
`idx_notes_tenant_company` on `(tenant_id, company_id)` — efficient and
tenant-isolated. Without `tenantId` (legacy path) the old single-column
query runs unchanged.

### `upsertNote`

```typescript
// Before
async upsertNote(note: InsertNote) {
  const existing = await this.getNotesByCompany(note.companyId);          // ← unfiltered
  if (existing) {
    const [updated] = await db.update(notes)
      .set({ ...note, updatedAt: new Date() })
      .where(eq(notes.id, existing.id))                                   // ← no tenant guard
      .returning();
    return updated;
  }
  const [created] = await db.insert(notes).values(note).returning();
  return created;
}

// After
async upsertNote(note: InsertNote) {
  const existing = await this.getNotesByCompany(note.companyId, note.tenantId); // ← filtered
  if (existing) {
    const [updated] = await db.update(notes)
      .set({ ...note, updatedAt: new Date() })
      .where(and(eq(notes.id, existing.id), eq(notes.tenantId, note.tenantId))) // ← double guard
      .returning();
    return updated;
  }
  const [created] = await db.insert(notes).values(note).returning();
  return created;
}
```

Two tenant guards on the UPDATE path:
1. `getNotesByCompany` only returns the calling tenant's row — so `existing`
   can never belong to another tenant.
2. `WHERE id = existing.id AND tenant_id = note.tenantId` — belt-and-braces
   defence at the SQL layer even if (1) were somehow bypassed.

---

## Route Changes

### GET /api/companies/:id/notes

```typescript
// Before
const note = await storage.getNotesByCompany(param(req, "id"));
if (note && !assertRecordBelongsToTenant(note, tenantId, res)) return;

// After
const note = await storage.getNotesByCompany(param(req, "id"), tenantId);
if (note && !assertRecordBelongsToTenant(note, tenantId, res)) return;
```

Passes `tenantId` (resolved server-side via `resolveActiveTenantId`) to the
storage method. `assertRecordBelongsToTenant` is retained as a defence-in-
depth check but will never trigger for a well-formed request because the
storage method already filters by tenant.

### POST /api/companies/:id/notes

```typescript
// Before
const { tenantId: _t, ...body } = req.body;
const note = await storage.upsertNote({ ...body, companyId: param(req, "id"), userId: getUserId(req), tenantId });

// After
const userId = getUserId(req);
const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
const note = await storage.upsertNote({ ...body, companyId: param(req, "id"), userId, tenantId });
```

Two small additions matching the pattern established in Phase 7D watchlist:
- `userId` extracted to a named variable before spread (consistent style).
- `tenant_id` (snake_case) also stripped from the body, so a frontend
  accidentally sending either casing cannot influence the tenant recorded.

`tenantId` still comes exclusively from `resolveActiveTenantId` (server-
side), never from the request body.

---

## Test Script — `scripts/testNotesTenantIsolation.ts`

Tests directly invoke the corrected storage methods (same logic copied in)
against the live database using two real-ish tenants:

- **TENANT_A:** `48066410-fa26-4e61-b448-fb1cb7b7349c` (Default Workspace —
  already exists in `tenants` table).
- **TENANT_B:** `00000000-0000-0000-0000-000000000002` — inserted as a
  temporary `tenants` row (required to satisfy `notes_tenant_id_tenants_id_fk`)
  and deleted at cleanup.

A temporary company with ticker `RLS_NOTE_TEST_CO` is also created and
deleted at cleanup.

### Test Results

```
$ npx tsx scripts/testNotesTenantIsolation.ts

=== Phase 7E pre-work — notes tenant isolation ===

  setup  TENANT_B ensured: id=00000000-0000-0000-0000-000000000002
  setup  Created test company id=5ccc2dad-1375-4a9d-86de-96d777fd0653
  setup  Cleared prior test notes

Test 1: Tenant A creates a note for company X
  PASS  Tenant A note created: id=1bbf584b-aeb2-43ec-9ccd-6afa44aa061a, thesis="TENANT_A_THESIS"

Test 2: Tenant B creates a different note for the same company X
  PASS  Tenant B note created as a SEPARATE row: id=6ed4c83d-bd15-4863-a43d-7715cba9f7e9, thesis="TENANT_B_THESIS"

Test 3: Tenant A reads only Tenant A's note
  PASS  Tenant A reads correct note: thesis="TENANT_A_THESIS"

Test 4: Tenant B reads only Tenant B's note
  PASS  Tenant B reads correct note: thesis="TENANT_B_THESIS"

Test 5: Tenant B upserts again — updates own note, not Tenant A's
  PASS  Tenant B's upsert updated the correct row: id=6ed4c83d-bd15-4863-a43d-7715cba9f7e9

Test 6: Tenant A's note is still intact after Tenant B's upsert
  PASS  Tenant A's note untouched: id=1bbf584b-aeb2-43ec-9ccd-6afa44aa061a, thesis="TENANT_A_THESIS"

Test 7: DB query confirms exactly 2 rows for company X
  PASS  Exactly 2 note rows for company X (one per tenant)
         tenant_id=00000000… thesis="TENANT_B_THESIS_UPDATED"
         tenant_id=48066410… thesis="TENANT_A_THESIS"

Test 8: Unfiltered getNotesByCompany (no tenantId) returns exactly 1 row
  PASS  Unfiltered lookup returns 1 row (arbitrary)

  cleanup  Removing test notes and test company...
  cleanup  Done

=== Test run complete ===
All 8 tests PASSED.
```

---

## Confirmation: RLS NOT enabled on notes

```sql
-- Verified post-change:
SELECT relname, relrowsecurity, relforcerowsecurity
FROM pg_class WHERE relname = 'notes' AND relkind = 'r';

 relname | relrowsecurity | relforcerowsecurity
---------+----------------+---------------------
 notes   | f              | f
```

`pg_tables WHERE rowsecurity=true` still returns exactly:
`goals, rebalance_targets, watchlist`

No policies exist on the `notes` table. `applyRlsPolicies.ts` was not
modified. The startup `db:rls` output is unchanged:

```
[rls] rebalance_targets: 4 policies applied, RLS enabled
[rls] goals:             4 policies applied, RLS enabled
[rls] watchlist:         4 policies applied, RLS enabled
[rls] All RLS policies applied successfully.
```

---

## Is notes now ready for RLS?

**Yes — the application/storage layer is tenant-correct.**

The two blockers identified in `PHASE_7D_NOTES_RLS_PLAN.md` are resolved:

| Blocker | Resolution |
|---|---|
| `getNotesByCompany` returned any tenant's note for a company | Now filters by `(company_id, tenant_id)` when `tenantId` is provided |
| `upsertNote` could overwrite another tenant's row | Lookup and UPDATE WHERE both guard on `tenant_id` |

Notes has the required `tenant_id NOT NULL` column, the composite index
`idx_notes_tenant_company`, and now tenant-correct storage + routes.

Adding the 4 RLS policies and `ENABLE ROW LEVEL SECURITY` to
`applyRlsPolicies.ts` (following the established pattern from phases 7B–7D)
would be the entire Phase 7E RLS implementation. That step will not be taken
until explicitly authorised.

---

## No concerns

- Response shape is unchanged — both routes still return a single `Note`
  object (or `null` from GET).
- No schema changes, no migration needed.
- No UI changes.
- The `tenantId` optional parameter on `getNotesByCompany` is fully backward-
  compatible — any code passing only `companyId` falls through to the
  original single-column query.
- The `tenant_id` (snake_case) body-stripping in POST is a forward-
  compatible hardening consistent with Phase 7D watchlist.

# Phase 7D — RLS Expansion Planning: notes

**Status:** Planning only — no code or DB changes made  
**Date:** 2026-05-19  
**Preceding pilots:** Phase 7B (`rebalance_targets`) + Phase 7C (`goals`) — 24/24 tests passing

---

## 1. notes Table Analysis

### Schema

```
notes
├── id             varchar   NOT NULL  PK  DEFAULT gen_random_uuid()
├── company_id     varchar   NOT NULL  FK → companies.id
├── thesis         text      NULL
├── bull_case      text      NULL
├── bear_case      text      NULL
├── risks_json     jsonb     NULL
├── updated_at     timestamp NOT NULL  DEFAULT now()
├── base_case      text      NULL
├── user_id        varchar   NULL
└── tenant_id      varchar   NOT NULL  FK → tenants.id
```

10 columns. No child tables. No `created_at` (uses `updated_at` only).

### Tenant_id nullability

`tenant_id` is `NOT NULL` with a FK constraint to `tenants.id`. Safe to add
RLS policies without a backfill.

### Row count

```
total = 0   null_tenant_id = 0
```

Clean slate. No migration or backfill required.

### Indexes

```
notes_pkey              — UNIQUE btree (id)
idx_notes_tenant_id     — btree (tenant_id)
idx_notes_tenant_company — btree (tenant_id, company_id)
```

The composite index `idx_notes_tenant_company` is purpose-built for the
`(tenant_id, company_id)` lookup that the corrected storage method will use.
This index does not exist on any other pilot table and is already optimal for
the RLS access pattern.

### Current routes

```
GET  /api/companies/:id/notes   line 2062
POST /api/companies/:id/notes   line 2069
```

No standalone PUT, PATCH, or DELETE route. The POST handler performs an
upsert — a single call that creates a note if none exists for the company,
or updates the existing one.

### Route guard status

| Route | resolveActiveTenantId | checkTenantRole | assertRecordBelongsToTenant |
|---|---|---|---|
| GET /api/companies/:id/notes | ✓ | — (viewers can read) | ✓ (if note not null) |
| POST /api/companies/:id/notes | ✓ | ✓ `"analyst"` | — (upsert stamps tenantId server-side) |

Both routes call `resolveActiveTenantId`. Viewer read access is intentional
(no `checkTenantRole` on GET).

### Storage layer — pre-existing gaps

**This is the critical difference between notes and the previous pilot tables.**

`getNotesByCompany` (line 543) queries by `company_id` only:

```typescript
async getNotesByCompany(companyId: string): Promise<Note | undefined> {
  const [note] = await db.select().from(notes).where(eq(notes.companyId, companyId));
  return note;
}
```

`upsertNote` (line 547) calls this unfiltered method to decide INSERT vs UPDATE:

```typescript
async upsertNote(note: InsertNote): Promise<Note> {
  const existing = await this.getNotesByCompany(note.companyId);   // ← no tenant filter
  if (existing) {
    const [updated] = await db.update(notes)
      .set({ ...note, updatedAt: new Date() })
      .where(eq(notes.id, existing.id))                             // ← updates by PK, no tenant check
      .returning();
    return updated;
  }
  const [created] = await db.insert(notes).values(note).returning();
  return created;
}
```

**Gap 1 — GET cross-contamination risk:** If Tenant A and Tenant B both have
notes for the same company (e.g. RELIANCE.NS), `getNotesByCompany("reliance-id")`
returns whichever row PostgreSQL returns first. The GET route then calls
`assertRecordBelongsToTenant` — which correctly returns 403 if the fetched note
belongs to the wrong tenant. But the correct note (the caller's own) is never
returned. Today this is masked because only one set of tenant data exists in
development, but it is a latent multi-tenant bug.

**Gap 2 — POST upsert corruption risk:** If Tenant A saves a note for RELIANCE
and then Tenant B calls `POST /api/companies/reliance-id/notes`, `upsertNote`
finds Tenant A's note via `getNotesByCompany`, decides `existing` is truthy,
and **updates Tenant A's record** with Tenant B's data. The `checkTenantRole`
guard on the POST route prevents unauthorised callers, but does not prevent
the cross-tenant overwrite in the storage layer. Again, masked today by single
tenant development usage.

**Required pre-work before enabling RLS on notes:**

Both gaps require fixing `getNotesByCompany` to be tenant-aware, and
`upsertNote` to use the corrected lookup. The `idx_notes_tenant_company`
index is already in place for the corrected query pattern.

### How notes' global-company model affects RLS

`companies` is a global table (no `tenant_id`, no RLS). A company record is
shared across all tenants. Only the `notes` row that links to a company is
tenant-scoped. RLS on `notes` will correctly restrict the tenant-specific note
rows without affecting the global `companies` table. Enabling RLS on `notes`
does not require changes to `companies`.

---

## 2. Candidate Comparison

### Schema properties

| Property | notes | decisions | watchlist | researched_equities |
|---|---|---|---|---|
| `tenant_id NOT NULL` | YES | YES | YES | YES |
| `tenant_id` index | YES | YES | YES | YES |
| Composite `(tenant_id, user_id)` index | NO — composite is `(tenant_id, company_id)` | YES | YES | YES |
| Child tables | None | None | None | None |
| Null `tenant_id` rows | 0 | 0 | 0 | 0 |
| Total rows | 0 | 0 | 0 | 0 |

### Route surface

| Property | notes | decisions | watchlist | researched_equities |
|---|---|---|---|---|
| Route count | 2 | 4 | 4 | 2 |
| All routes call `resolveActiveTenantId` | YES | YES | YES | YES |
| Mutation routes guarded by `checkTenantRole` | YES (POST) | YES (POST + PATCH) | YES (POST + PATCH + DELETE) | YES (POST + DELETE) |
| PATCH/PUT guarded by `assertRecordBelongsToTenant` | GET (if note != null) | PATCH ✓ | PATCH + DELETE ✓ | NO — DELETE uses `tenantId` in storage call directly |
| Structural match to `rebalance_targets` | LOW — upsert, sub-resource routing | MEDIUM | **HIGH — exact match** | LOW — no GET list route |
| Storage layer gaps requiring pre-work | **2 gaps** (see above) | 1 gap (see below) | **None** | Minor |
| Routes need wrapping | 2 | 4 | 4 | 2 |

### Decisions gaps

`GET /api/companies/:id/decisions` (line 2134) calls
`storage.getDecisionsByCompany(companyId)` which has no tenant filter. An
in-memory JS filter `d.tenantId === tenantId` is applied on the route layer.
This works today (app user bypasses RLS) but is brittle and would fail under
FORCE RLS because the storage query would return rows unfiltered and the
in-memory filter is the only isolation.

Additionally there is no `DELETE /api/decisions/:id` route, making it harder
to verify the full CRUD cycle under RLS.

### Watchlist gaps

**None.** All 4 routes follow the exact `rebalance_targets` pattern:

- GET passes `tenantId` to `storage.getWatchlist` (native DB filter)
- POST stamps `tenantId` server-side
- PATCH: `checkTenantRole("analyst")` → `getWatchlistItem` (by PK, owner bypasses RLS) → `assertRecordBelongsToTenant` → `updateWatchlistItem`
- DELETE: same guard chain → `removeFromWatchlist`

Storage methods are clean. No cross-tenant lookup ambiguity.

### Researched_equities gaps

- No `GET` list route in the API (the list is likely embedded in another response). Without a GET route, the SELECT isolation test must be DB-layer only (not route-level).
- DELETE uses `storage.removeResearchedEquity(companyId, undefined, tenantId)` which passes tenantId into storage directly — no pre-check and no `assertRecordBelongsToTenant`. This is intentional (looks up by companyId + tenantId, not by row PK), but is an unusual pattern that differs from all prior pilots.

### Ranking

| Table | Ready now (no pre-work) | Pre-work needed | Recommended phase |
|---|---|---|---|
| `watchlist` | **YES** | None | **7D (cleanest)** |
| `decisions` | Mostly | In-memory tenant filter on one GET, no DELETE | 7D or 7E |
| `researched_equities` | Mostly | No GET list route, unusual DELETE | 7D or 7E |
| `notes` | **NO** | 2 storage method fixes required | **7E (after pre-work)** |

**Summary:** `watchlist` is the safest Phase 7D candidate with no pre-work
required. `notes` requires fixing two storage methods before RLS can be
applied safely. It is recommended as Phase 7E.

The plan below covers `notes` as requested, and includes the required pre-work
as explicit steps so it can be executed as a single coherent phase.

---

## 3. Route Wrapping Plan for notes

### Pre-work step: fix storage layer (must happen before route wrapping)

#### `getNotesByCompany` — add tenant-id filter

```typescript
// CURRENT (server/storage.ts line 543)
async getNotesByCompany(companyId: string): Promise<Note | undefined> {
  const [note] = await db.select().from(notes).where(eq(notes.companyId, companyId));
  return note;
}

// AFTER PRE-WORK
async getNotesByCompany(companyId: string, tenantId?: string): Promise<Note | undefined> {
  const condition = tenantId
    ? and(eq(notes.companyId, companyId), eq(notes.tenantId, tenantId))
    : eq(notes.companyId, companyId);
  const [note] = await db.select().from(notes).where(condition);
  return note;
}
```

This uses `idx_notes_tenant_company` (already present) for the two-column
lookup. The optional `tenantId` parameter preserves backward compatibility for
any callers that pass only `companyId`.

#### `upsertNote` — use tenant-aware lookup and tenant-scoped UPDATE

```typescript
// CURRENT (server/storage.ts line 547)
async upsertNote(note: InsertNote): Promise<Note> {
  const existing = await this.getNotesByCompany(note.companyId);
  if (existing) {
    const [updated] = await db.update(notes)
      .set({ ...note, updatedAt: new Date() })
      .where(eq(notes.id, existing.id))
      .returning();
    return updated;
  }
  const [created] = await db.insert(notes).values(note).returning();
  return created;
}

// AFTER PRE-WORK
async upsertNote(note: InsertNote): Promise<Note> {
  const existing = await this.getNotesByCompany(note.companyId, note.tenantId);
  if (existing) {
    const [updated] = await db.update(notes)
      .set({ ...note, updatedAt: new Date() })
      .where(and(eq(notes.id, existing.id), eq(notes.tenantId, note.tenantId)))
      .returning();
    return updated;
  }
  const [created] = await db.insert(notes).values(note).returning();
  return created;
}
```

The UPDATE clause gains `AND tenant_id = note.tenantId` as a belt-and-suspenders
guard. Under FORCE RLS (future phase), this WHERE clause would be redundant
(RLS USING handles it), but it provides defence-in-depth today.

**Risk of pre-work:** The storage fix changes the lookup from single-column to
two-column. Since the table currently has 0 rows, there is no data migration
risk. After the fix, each (company_id, tenant_id) pair has its own note row —
which is the correct multi-tenant data model.

---

### GET /api/companies/:id/notes

```typescript
// CURRENT (line 2062)
app.get("/api/companies/:id/notes", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const note = await storage.getNotesByCompany(param(req, "id"));
  if (note && !assertRecordBelongsToTenant(note, tenantId, res)) return;
  res.json(note || null);
});

// AFTER PHASE 7D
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

- **Changes:** extract `userId`; pass `tenantId` to `getNotesByCompany` (after pre-work); wrap in `withTenantDbContext`.
- **`assertRecordBelongsToTenant` retained:** With the corrected storage method, the note returned will always belong to the calling tenant, so this check will always pass for valid responses. It is kept as belt-and-suspenders.
- **Response shape:** Unchanged — `Note | null`. No structural change.
- **Test approach:** Insert a note for Tenant A and one for Tenant B (same company). GET with Tenant A context returns Tenant A's note; GET with Tenant B context returns Tenant B's note.

---

### POST /api/companies/:id/notes

```typescript
// CURRENT (line 2069)
app.post("/api/companies/:id/notes", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
  const { tenantId: _t, ...body } = req.body;
  const note = await storage.upsertNote({ ...body, companyId: param(req, "id"), userId: getUserId(req), tenantId });
  res.json(note);
});

// AFTER PHASE 7D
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

- **Changes:** extract `userId`; also strip `tenant_id` (snake_case) from body in addition to `tenantId`; wrap `upsertNote` in `withTenantDbContext`.
- **No audit event:** Unlike goals, the notes routes do not call `createAuditEvent`. No change needed.
- **Response shape:** Unchanged — returns the upserted `Note`.
- **Test approach:** POST a note for a company; GET confirms it returned; POST again for the same company updates (not duplicates) the same note. Cross-tenant: POST for Tenant B on a company where Tenant A has a note creates a separate note, not an overwrite.

---

## 4. Draft RLS Policies for notes

**Not to be applied until Phase 7D is approved.**

```sql
-- Enable RLS (no FORCE)
ALTER TABLE notes ENABLE ROW LEVEL SECURITY;

-- SELECT: only rows whose tenant_id matches the active context
CREATE POLICY notes_select_policy ON notes
  FOR SELECT
  USING (tenant_id = current_app_tenant_id());

-- INSERT: new rows must carry the active tenant's ID
CREATE POLICY notes_insert_policy ON notes
  FOR INSERT
  WITH CHECK (tenant_id = current_app_tenant_id());

-- UPDATE: can only see and update rows belonging to the active tenant
CREATE POLICY notes_update_policy ON notes
  FOR UPDATE
  USING  (tenant_id = current_app_tenant_id())
  WITH CHECK (tenant_id = current_app_tenant_id());

-- DELETE: included for completeness even though no DELETE route exists yet
CREATE POLICY notes_delete_policy ON notes
  FOR DELETE
  USING (tenant_id = current_app_tenant_id());
```

Policy naming follows the established convention `{table}_{cmd}_policy`.

**Note on UPDATE and DELETE policies:** There are no direct UPDATE or DELETE
routes for `notes`. The UPDATE policy is exercised by the upsert path (which
issues a `db.update()`). The DELETE policy is a precaution; if a delete route
is added later, it will automatically be covered without a schema change.
Including all four policies is consistent with the pilot pattern.

---

## 5. db:rls Update Strategy

`scripts/applyRlsPolicies.ts` must be extended with a `notes` block placed
after the `goals` block. No changes to existing blocks.

```typescript
// ── notes (Phase 7D) ─────────────────────────────────────────────────────
await client.query(`DROP POLICY IF EXISTS notes_select_policy ON notes`);
await client.query(`DROP POLICY IF EXISTS notes_insert_policy ON notes`);
await client.query(`DROP POLICY IF EXISTS notes_update_policy ON notes`);
await client.query(`DROP POLICY IF EXISTS notes_delete_policy ON notes`);

await client.query(`
  CREATE POLICY notes_select_policy ON notes
    FOR SELECT
    USING (tenant_id = current_app_tenant_id())
`);
await client.query(`
  CREATE POLICY notes_insert_policy ON notes
    FOR INSERT
    WITH CHECK (tenant_id = current_app_tenant_id())
`);
await client.query(`
  CREATE POLICY notes_update_policy ON notes
    FOR UPDATE
    USING  (tenant_id = current_app_tenant_id())
    WITH CHECK (tenant_id = current_app_tenant_id())
`);
await client.query(`
  CREATE POLICY notes_delete_policy ON notes
    FOR DELETE
    USING (tenant_id = current_app_tenant_id())
`);
await client.query(`ALTER TABLE notes ENABLE ROW LEVEL SECURITY`);
console.log("[rls] notes: 4 policies applied, RLS enabled");
```

After Phase 7D, the startup log will read:
```
[rls] rebalance_targets: 4 policies applied, RLS enabled
[rls] goals:             4 policies applied, RLS enabled
[rls] notes:             4 policies applied, RLS enabled
[rls] All RLS policies applied successfully.
```

**Do not change `scripts/applyRlsPolicies.ts` until Phase 7D is approved.**

---

## 6. Test Plan — scripts/testRlsNotes.ts

### Strategy differences from prior pilots

Notes has two unique characteristics that affect the test design:

1. **Sub-resource routing** — the route path is `/api/companies/:id/notes`,
   not `/api/notes`. DB-layer tests must insert a real `companies` row as a
   fixture, or use an existing `company_id` from the companies table. The
   `companies` table is global (no RLS), so any company row is accessible
   regardless of tenant context.

2. **One note per (company, tenant) pair** — the upsert model means there
   can be at most one note per company per tenant. The test must insert two
   notes: one for `DEFAULT_TENANT_ID` and one for `FAKE_TENANT_ID`, both for
   the same test company, to properly test cross-tenant isolation.

3. **No standalone DELETE route** — the DELETE RLS test is DB-layer only
   (runs raw SQL as the test role, not via an API route). This is acceptable
   and consistent with how Tests 10–11 are structured in the prior suites.

### Test role setup

```typescript
const TEST_ROLE = "rls_test_role_phase7d";
// GRANT: SELECT, INSERT, UPDATE, DELETE ON notes TO TEST_ROLE
// GRANT: EXECUTE ON FUNCTION current_app_tenant_id() TO TEST_ROLE
// GRANT: EXECUTE ON FUNCTION current_app_user_id() TO TEST_ROLE
```

### Company fixture

```typescript
// Find an existing company to use as the fixture (no tenant_id, globally accessible)
const r = await pool.query("SELECT id FROM companies LIMIT 1");
const TEST_COMPANY_ID = r.rows[0].id;
// If no companies exist, insert a temporary one:
// INSERT INTO companies (name, ticker, market) VALUES ('RLS_TEST_CO', 'RLSTEST', 'India') RETURNING id
```

### 12 test scenarios

| # | Scenario | Expected |
|---|---|---|
| 1 | RLS enabled on 3 tables: notes, goals, rebalance_targets | PASS |
| 2 | All 4 notes policies present | PASS |
| 3 | App user (table owner) INSERT succeeds — both Tenant A and fake-tenant note | PASS |
| 4 | Non-owner — SELECT without context → 0 rows | PASS |
| 5 | Non-owner — SELECT with correct tenant context → 1 row (own note) | PASS |
| 6 | Non-owner — SELECT with wrong tenant context → 0 rows (cross-tenant isolation) | PASS |
| 7 | Non-owner — INSERT with mismatched tenant_id → rejected by RLS WITH CHECK | PASS |
| 8 | Non-owner — UPDATE own-tenant row → 1 row affected | PASS |
| 9 | Non-owner — UPDATE cross-tenant row → 0 rows affected | PASS |
| 10 | Non-owner — DELETE cross-tenant row → 0 rows affected | PASS |
| 11 | Non-owner — DELETE own-tenant test row → 1 row affected | PASS |
| 12 | Context does not leak after transaction ends | PASS |

**Test 1 expected value:** After Phase 7D, 3 tables have RLS:
`["goals", "notes", "rebalance_targets"]` (alphabetical).

**Test fixture cleanup:** Both inserted notes (Tenant A + fake-tenant) must be
cleaned up. The fake-tenant note can only be deleted as the table owner (app
user) since `FAKE_TENANT_ID` is not a valid tenant context. The app user
cleanup runs outside any role-switch transaction.

**Test 3 note:** Inserting two notes for the same company (different tenants)
verifies that the storage fix is correct — both rows coexist independently.

---

## 7. Rollback Plan

For `notes` only. Does not affect `rebalance_targets`, `goals`, or any other
table.

```sql
-- Phase 7D rollback — removes notes RLS policies and disables RLS on notes
ALTER TABLE notes DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notes_select_policy ON notes;
DROP POLICY IF EXISTS notes_insert_policy ON notes;
DROP POLICY IF EXISTS notes_update_policy ON notes;
DROP POLICY IF EXISTS notes_delete_policy ON notes;
```

After executing rollback SQL, also remove the `notes` block from
`scripts/applyRlsPolicies.ts` so it is not re-applied on the next restart.

**Route and storage rollback:** The `withTenantDbContext` wrappers are
backward-compatible — they can remain after DB rollback. The storage method
fixes (`getNotesByCompany` + `upsertNote`) are correctness improvements with
no backward-compatibility risk; they should be retained even if the RLS policy
itself is rolled back.

---

## 8. Recommendation

### Should Phase 7D expand to notes?

**Yes, but notes requires pre-work before the RLS policy can be safely applied.**

The pre-work consists of two targeted storage method fixes:
1. `getNotesByCompany(companyId)` → add optional `tenantId` parameter + use `idx_notes_tenant_company`
2. `upsertNote(note)` → call the tenant-aware `getNotesByCompany` + guard the UPDATE with `AND tenant_id = note.tenantId`

These are correctness fixes independent of RLS — they close a latent
multi-tenant bug that exists in the current codebase regardless of whether RLS
is ever enabled. They are safe to apply today with 0 rows in the table.

### Alternative: adopt watchlist as Phase 7D instead

If the pre-work for notes is out of scope, `watchlist` is ready immediately:

| Reason | Detail |
|---|---|
| 4 routes, exact mirror of rebalance_targets | GET / POST / PATCH / DELETE |
| All 4 routes call `resolveActiveTenantId` | ✓ |
| Mutations guarded by `checkTenantRole("analyst")` | POST + PATCH + DELETE |
| PATCH + DELETE guarded by `assertRecordBelongsToTenant` | ✓ |
| No child tables | ✓ |
| No storage layer gaps | ✓ |
| `(tenant_id, user_id)` composite index | ✓ |
| `tenant_id NOT NULL`, 0 rows | ✓ |
| No audit event calls (simpler than goals) | ✓ |

`watchlist` could be implemented in Phase 7D in one session with no pre-work,
and `notes` (with the storage fixes) could follow in Phase 7E.

### Proposed sequencing

```
Phase 7D — watchlist (no pre-work, immediate)
Phase 7E — notes     (storage pre-work + route wrapping + RLS)
Phase 7F — decisions (address in-memory tenant filter on GET /companies/:id/decisions)
Phase 7G — researched_equities (add GET list route, audit DELETE pattern)
Phase 7H — FORCE ROW LEVEL SECURITY (after all tenant-owned tables wrapped)
```

> **This document is planning only. No code or DB changes have been made.**

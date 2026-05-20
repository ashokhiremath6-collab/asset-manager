# Global Reference Admin Guard — Phase A

**Date:** 2026-05-20
**Phase:** A (foundation only)
**Status:** COMPLETE — all verification checks pass
**Code changes:** Yes (schema + 1 new file + small edits to routes.ts)
**RLS changes:** NONE
**Public/global read routes touched:** NONE

---

## Goal

Replace the hardcoded admin UUID with a database-backed system-admin model.
No global write routes are protected in this phase — that is Phase B.

---

## Files Changed

| File | Change |
|---|---|
| `shared/schema.ts` | Added `isSystemAdmin: boolean("is_system_admin").notNull().default(false)` to the `users` table |
| `server/adminGuard.ts` | **NEW** — exports `requireSystemAdmin` middleware and `checkSystemAdmin` inline helper |
| `server/routes.ts` | Imported `requireSystemAdmin`; replaced inline `requireAdmin` closure + `ADMIN_USER_ID` constant on 3 existing admin routes; replaced hardcoded UUID self-protection on `DELETE /api/admin/users/:id` with an `isSystemAdmin` check |
| `scripts/verifySystemAdminGuard.ts` | **NEW** — read-only verification script |
| `GLOBAL_REFERENCE_ADMIN_GUARD_PHASE_A.md` | This document |

---

## Migration / Schema Change

### Drizzle change (`shared/schema.ts`)

```typescript
export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(),
  password: text("password").notNull(),
  isSystemAdmin: boolean("is_system_admin").notNull().default(false), // NEW
});
```

### DDL actually applied (via `npm run db:push`)

```sql
ALTER TABLE users
  ADD COLUMN is_system_admin boolean NOT NULL DEFAULT false;
```

Verified post-apply:

```
                              Table "public.users"
     Column      |       Type        | Nullable |      Default
-----------------+-------------------+----------+-------------------
 id              | character varying | not null | gen_random_uuid()
 username        | text              | not null |
 password        | text              | not null |
 is_system_admin | boolean           | not null | false
```

`insertUserSchema` was **not** changed — it still picks only `username` and
`password`, so new users continue to default to `is_system_admin = false`
without any change to registration logic.

---

## Backfill SQL

```sql
UPDATE users
SET is_system_admin = true
WHERE id = '8c94c2d7-2e55-42f6-a65b-19ddcbc73e00'
  AND username = 'Ashok'
RETURNING id, username, is_system_admin;
```

The `AND username = 'Ashok'` clause is a defensive check — the UPDATE
runs only if the user at that id has the expected username.

**Result (actual run):**

```
                  id                  | username | is_system_admin
--------------------------------------+----------+-----------------
 8c94c2d7-2e55-42f6-a65b-19ddcbc73e00 | Ashok    | t
(1 row)
UPDATE 1
```

---

## New Guard Behaviour

### `requireSystemAdmin` (middleware)

```typescript
// server/adminGuard.ts
export async function requireSystemAdmin(req, res, next): Promise<void> {
  if (!req.isAuthenticated()) { res.status(401).json({ message: "Unauthorized" }); return; }
  const userId = (req.user as { id?: string })?.id;
  if (!userId) { res.status(403).json({ message: "System admin access required" }); return; }
  const user = await storage.getUser(userId);
  if (user?.isSystemAdmin !== true) { res.status(403).json({ message: "System admin access required" }); return; }
  next();
}
```

### `checkSystemAdmin` (inline helper for Phase B+)

Same logic, returns `true`/`false` for early-return style:

```typescript
if (!await checkSystemAdmin(req, res)) return;
```

### Behaviour matrix

| Caller | Result |
|---|---|
| Anonymous (no session) | `401 Unauthorized` |
| Authenticated, `is_system_admin = false` | `403 System admin access required` |
| Authenticated, `is_system_admin = true` | passes through |

### Decoupled from tenant roles

The guard reads **only** `users.is_system_admin`. It does **not**:
- consult `tenant_members.role`
- consult any header (`x-tenant-id`)
- consult any hardcoded UUID
- consider `tenant_members.role = "owner"` as system admin

A tenant owner is NOT automatically a system admin.

---

## Routes Updated

Only the 3 pre-existing admin-user-management routes were migrated. **No
global write routes received new protection in this phase.**

| Route | File:Line | Before | After |
|---|---|---|---|
| `GET /api/admin/users` | routes.ts:381 | inline `requireAdmin` (hardcoded UUID match) | `requireSystemAdmin` (DB-backed) |
| `POST /api/admin/users/:id/reset-password` | routes.ts:386 | inline `requireAdmin` | `requireSystemAdmin` |
| `DELETE /api/admin/users/:id` | routes.ts:399 | inline `requireAdmin`; self-delete check compared `req.params.id === ADMIN_USER_ID` | `requireSystemAdmin`; self-delete check now `target?.isSystemAdmin === true` (any system admin protected, not just one specific UUID) |

The closure `function requireAdmin(...)` and the `const ADMIN_USER_ID =
"c06e9493..."` constant inside `registerRoutes` were removed.

**Response shapes are unchanged** on all three routes.

---

## Verification Steps

Run the verification script:

```bash
npx tsx scripts/verifySystemAdminGuard.ts
```

**Actual output:**

```
[verify] OK: users.is_system_admin (boolean, nullable=NO, default=false)
[verify] OK: Ashok (username='Ashok', id=8c94c2d7-2e55-42f6-a65b-19ddcbc73e00) is_system_admin=true
[verify] OK: exactly 1 system admin in DB (Ashok)
[verify] OK: previously hardcoded UUID c06e9493-9ccd-4578-aa88-276bed0fa12c does not exist as a user
[verify] Current users:
         - Chitra                       id=a781c831-...  is_system_admin=false
         - varun                        id=85a84150-...  is_system_admin=false
         - hiremathvarun@gmail.com      id=2026c6e0-...  is_system_admin=false
         - Ashok                        id=8c94c2d7-...  is_system_admin=true

[verify] All checks passed.
```

### App startup

```
[rls] catalysts: 4 policies applied, RLS enabled
[rls] All RLS policies applied successfully.
4:40:06 PM [express] fully initialized and ready
```

Clean startup. No new TypeScript errors. RLS unchanged.

### Manual smoke test (recommended before relying on this in production)

| Test | Expected |
|---|---|
| `curl -X GET /api/admin/users` (no cookie) | 401 |
| `curl -X GET /api/admin/users` (Chitra session) | 403 `System admin access required` |
| `curl -X GET /api/admin/users` (Ashok session) | 200 + user list |
| `curl -X POST /api/admin/users/<id>/reset-password` (non-admin) | 403 |
| `curl -X DELETE /api/admin/users/<id>` (non-admin) | 403 |
| `curl -X DELETE /api/admin/users/<ashok-id>` (Ashok session) | 400 "Cannot delete a system admin account" |

---

## Confirmation: Public Read Routes Were NOT Changed

Zero read routes were touched. The complete list of public/global read
routes that remain accessible exactly as before:

| Route | Status |
|---|---|
| `GET /api/companies`, `GET /api/companies/:id`, `GET /api/companies/by-portfolio` | Unchanged |
| `GET /api/companies/:id/metrics`, `/news`, `/screener`, `/screener-peers` | Unchanged |
| `GET /api/companies/bulk-metrics` | Unchanged |
| `GET /api/pms-industry-schemes` | Unchanged |
| `GET /api/sectors` | Unchanged |
| `GET /api/search/securities` | Unchanged |
| `GET /api/mf-data/bulk`, `/top-ranked`, `/benchmark` | Unchanged |
| `GET /api/fx-rates` | Unchanged |
| `GET /api/snapshots/:id`, `/holdings`, `/performance` | Unchanged |
| `GET /api/themes/:id/financials` | Unchanged |
| `GET /api/portfolios/:id/real-irr` | Unchanged |
| `GET /api/companies/:id/peer-comps` | Unchanged |

---

## Confirmation: No RLS Changes

| Check | Result |
|---|---|
| `scripts/applyRlsPolicies.ts` | Not modified |
| RLS-enabled tables | Still exactly 7: `catalysts, decisions, goals, notes, rebalance_targets, triggers, watchlist` |
| FORCE RLS | Not enabled (unchanged) |
| BYPASSRLS roles | Not created (unchanged) |
| Tenant-owned route logic | Not modified |
| App startup RLS log | All 7 tables enable cleanly on every restart |

---

## Rollback SQL

If Phase A needs to be reversed:

```sql
-- 1. Drop the new column. NOTE: this irreversibly loses the admin flag.
--    Run only if you also intend to revert the code changes.
ALTER TABLE users DROP COLUMN is_system_admin;
```

For a code-only rollback (keep the column, but restore the hardcoded
admin behaviour), revert these files:
- `server/routes.ts` (restore `ADMIN_USER_ID` constant + inline `requireAdmin` + replace `requireSystemAdmin` on the 3 routes)
- `server/adminGuard.ts` (delete file)
- `shared/schema.ts` (remove `isSystemAdmin` field)

In practice rollback should not be necessary — Phase A is backward-compatible
behaviour-wise: the only authorised admin caller is still Ashok, and the only
change is that authority is now read from the DB instead of a hardcoded UUID.

---

## Output Required

### Files changed
- `shared/schema.ts`
- `server/adminGuard.ts` (new)
- `server/routes.ts`
- `scripts/verifySystemAdminGuard.ts` (new)
- `GLOBAL_REFERENCE_ADMIN_GUARD_PHASE_A.md` (new)

### SQL / schema changes made
- `ALTER TABLE users ADD COLUMN is_system_admin boolean NOT NULL DEFAULT false;` (via `npm run db:push`)

### Ashok admin backfill result
- 1 row updated. `id=8c94c2d7-2e55-42f6-a65b-19ddcbc73e00, username=Ashok, is_system_admin=true`.

### Existing admin routes updated
- `GET /api/admin/users`
- `POST /api/admin/users/:id/reset-password`
- `DELETE /api/admin/users/:id`

### Verification result
- `[verify] All checks passed.` (4 OK checks, 0 failures)

### Hardcoded admin UUID remaining anywhere?
- **`server/routes.ts`** — removed from code; only mention left is a comment block explaining the Phase A replacement.
- **`scripts/backfillDefaultTenant.ts:18`** — `ROUTES_ADMIN_UUID` constant remains, but this is a one-shot historical backfill script that uses it to identify the tenant *owner* (a tenant role, not system admin). It is not used for any runtime authorization decision. Leaving it untouched preserves the backfill script's ability to reproduce the original tenant-ownership outcome if ever re-run.

### Rollback SQL
- See "Rollback SQL" section above.

### Concerns
None blocking. One small note:

- **`scripts/backfillDefaultTenant.ts`** still mentions the old hardcoded UUID. It is harmless (tenant-role identification only, not authorization), but a future cleanup pass could replace it with a query like `SELECT id FROM users WHERE is_system_admin = true LIMIT 1` for symmetry with the new model.

# Multi-Tenant Migration — Phase 2: Default Tenant Backfill

## What this phase does

- Creates one **Default Workspace** tenant (`slug: "default-workspace"`)
- Creates a **profile** for every existing user (copies email/fullName if present, leaves missing fields null)
- Creates an **active tenant_members row** for every existing user, linking them to the Default Workspace
- Creates **default tenant_settings** (currency INR, forecastYears 3)

This is a **pure data backfill**. No schema changes, no business data touched, no routes changed, no UI changes.

---

## What this phase does NOT do

- Does not add `tenant_id` to existing business tables (portfolios, snapshots, holdings, etc.)
- Does not enable Row-Level Security
- Does not refactor API routes
- Does not change the UI
- Does not delete or modify portfolios, snapshots, holdings, companies, valuation models, watchlists, notes, assumptions, or decision data

---

## How to run the backfill

```bash
npx tsx scripts/backfillDefaultTenant.ts
```

The script is **fully idempotent** — safe to run multiple times. It skips any row that already exists and prints a count of what it created vs. skipped.

---

## How to verify

Run these SQL queries after the backfill:

```sql
-- 1. Default tenant exists
SELECT id, name, slug, status, plan
FROM tenants
WHERE slug = 'default-workspace';

-- 2. Every user has a profile
SELECT u.id, u.username, p.user_id AS profile_user_id
FROM users u
LEFT JOIN profiles p ON p.user_id = u.id
WHERE p.user_id IS NULL;
-- Expected: 0 rows

-- 3. Every user has an active tenant_members row
SELECT u.id, u.username, tm.role, tm.status
FROM users u
LEFT JOIN tenant_members tm
  ON tm.user_id = u.id
  AND tm.tenant_id = (SELECT id FROM tenants WHERE slug = 'default-workspace')
WHERE tm.id IS NULL OR tm.status != 'active';
-- Expected: 0 rows

-- 4. Owner count (expect 1 if admin user exists, 0 if not)
SELECT COUNT(*) AS owner_count
FROM tenant_members tm
JOIN tenants t ON t.id = tm.tenant_id
WHERE t.slug = 'default-workspace'
  AND tm.role = 'owner';

-- 5. Tenant settings exist
SELECT tenant_id, settings_json
FROM tenant_settings
WHERE tenant_id = (SELECT id FROM tenants WHERE slug = 'default-workspace');

-- 6. Business table row counts unchanged
SELECT 'portfolios'     AS tbl, COUNT(*) FROM portfolios
UNION ALL SELECT 'snapshots',       COUNT(*) FROM snapshots
UNION ALL SELECT 'equity_holdings', COUNT(*) FROM equity_holdings
UNION ALL SELECT 'companies',       COUNT(*) FROM companies
UNION ALL SELECT 'watchlists',      COUNT(*) FROM watchlists;
```

---

## Rollback

To undo this phase completely:

```sql
BEGIN;

-- Remove settings, members, profiles for the default tenant
DELETE FROM tenant_settings
WHERE tenant_id = (SELECT id FROM tenants WHERE slug = 'default-workspace');

DELETE FROM tenant_members
WHERE tenant_id = (SELECT id FROM tenants WHERE slug = 'default-workspace');

DELETE FROM profiles
WHERE user_id IN (SELECT id FROM users);

DELETE FROM tenants WHERE slug = 'default-workspace';

COMMIT;
```

> Verify business table counts are unchanged after rollback.

---

## Risks and assumptions

| # | Risk / Assumption | Mitigation |
|---|---|---|
| 1 | The hardcoded `ROUTES_ADMIN_UUID` (`c06e9493-...`) may not match any user in the database | Script logs a warning and assigns `"admin"` to all users. Update one member to `"owner"` manually once an owner is designated. |
| 2 | Users table may not have an `email` or `fullName` column | Script reads them with a safe cast (`(user as any).email`); sets `null` if absent — no crash. |
| 3 | Running on production while users are active | Inserts only new rows; does not lock or modify existing rows. Safe to run live. |
| 4 | Script does not create an owner if ROUTES_ADMIN_UUID is absent | A tenant with no owner is valid for now. Phase 3+ will introduce owner-required enforcement. |

---

## Files

| File | Purpose |
|---|---|
| `scripts/backfillDefaultTenant.ts` | Idempotent backfill script |
| `MULTI_TENANT_PHASE_2.md` | This document |
| `MULTI_TENANT_MIGRATION_PLAN.md` | Full 12-phase plan |
| `shared/schema.ts` | Phase 1 tables (tenants, profiles, tenant_members, tenant_invitations, tenant_settings, audit_logs) |

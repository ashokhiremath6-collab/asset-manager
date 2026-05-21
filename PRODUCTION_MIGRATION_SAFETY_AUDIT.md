# Production Migration Safety Audit

**Date:** 2026-05-21
**Trigger:** Publish UI surfaced warnings about adding `NOT NULL tenant_id` columns to populated production tables.
**Verdict:** ⛔ **DO NOT PUBLISH AS-IS.** Production would fail mid-migration on multiple `ALTER TABLE ... ADD COLUMN tenant_id ... NOT NULL` statements because populated tables cannot accept a non-null column without a default or a backfill. A safe migration plan is provided in §6.

This audit was performed read-only. No code was changed, no migration was run, no production data was modified.

---

## 1. Which database is being targeted by the Publish migration?

| | Identifier (no secrets) |
|---|---|
| Dev database | Replit-managed PostgreSQL behind the workspace `DATABASE_URL` (Neon `neondb`, role `neondb_owner`) |
| Prod database | A separate Replit-managed PostgreSQL behind the **deployment's** environment-bound `DATABASE_URL`. Confirmed via read-only replica query: `current_database() = neondb`, role `neondb_owner`, Postgres `16.14`. |

**The Publish flow diffs dev vs. prod and applies the resulting SQL to prod.** It does **not** apply anything to dev.

Tooling in this project:
- Drizzle Kit, **push mode** (`drizzle.config.ts` → `out: "./migrations"`, but there is no `migrations/` directory; schema source of truth is `shared/schema.ts`).
- `npm run db:push` runs `drizzle-kit push` against `DATABASE_URL`.
- `npm run db:rls` runs `scripts/applyRlsPolicies.ts` against `DATABASE_URL`.
- Dev workflow command (`.replit`): `npm run db:push && npm run db:rls && npm run dev`.
- **Deployment build/run commands do NOT include `db:push` or `db:rls`.** Schema sync to production happens **only** via Replit's Publish-time diff.

---

## 2. What will the Publish flow attempt to apply to production?

There is no migration file list to enumerate (Drizzle push mode produces no checked-in `.sql` files). The "migration" is a SQL diff that Replit computes at Publish time by comparing the live dev schema to the live prod schema. Based on the column-level diff captured for this report, the diff will contain at least:

### 2a. New tables to CREATE (11)

| New table | Source | Notes |
|---|---|---|
| `tenants` | older multi-tenant migration | parent table — must be created **first** |
| `tenant_members` | older multi-tenant migration | FK to `tenants` and `users` |
| `tenant_invitations` | older multi-tenant migration | FK to `tenants` |
| `tenant_settings` | older multi-tenant migration | FK to `tenants` |
| `audit_logs` | older multi-tenant migration | nullable `tenant_id` |
| `profiles` | older app change | unrelated to SIF |
| `sif_master` | SIF Phase 2 | global (no `tenant_id`) |
| `sif_nav_history` | SIF Phase 2 | global, unique `(sif_id, as_of_date)` |
| `sif_holdings_disclosure` | SIF Phase 2 | global |
| `sif_disclosure_event` | SIF Phase 2 | global |
| `sif_manager_history` | SIF Phase 2 | global |

### 2b. Existing tables to ALTER (25)

- `users` — add `is_system_admin BOOLEAN NOT NULL DEFAULT false`. ✅ Safe even with rows (default supplies the value).
- 24 existing tables get `ADD COLUMN tenant_id VARCHAR NOT NULL REFERENCES tenants(id)` (no DEFAULT). See §4.

### 2c. What will NOT be applied at Publish

- **RLS policies.** `scripts/applyRlsPolicies.ts` is run by the dev workflow only. Deployment's `[deployment].build`/`run` do not execute it, so the 7 dev RLS-enabled tables (`catalysts`, `decisions`, `goals`, `notes`, `rebalance_targets`, `triggers`, `watchlist`) will be **created in prod without RLS**. The application's tenant filtering at the SQL layer still works (queries always filter by tenant), but the defence-in-depth RLS layer is absent in prod unless someone runs `db:rls` against the prod connection string after publish.
- **The 3 cancelled SIF follow-up tasks (#7, #8, #9).** No code from those is in the diff.

---

## 3. Migration breakdown by origin

| Category | What it does | Items |
|---|---|---|
| **SIF Phase 2 only** | New global reference data; no `tenant_id`; no RLS; no FK to tenant tables | CREATE `sif_master`, `sif_nav_history`, `sif_holdings_disclosure`, `sif_disclosure_event`, `sif_manager_history` |
| **Older multi-tenant migration** | Foundation for tenant isolation, accumulated in dev before this audit | CREATE `tenants`, `tenant_members`, `tenant_invitations`, `tenant_settings`, `audit_logs`; ALTER `users` to add `is_system_admin`; ALTER 24 tables to add `tenant_id` |
| **RLS-related** | Tenant-scoped RLS policies + helper functions (`current_app_tenant_id`, `current_app_user_id`) on 7 tables | **Not in the Publish diff** — applied only by the dev workflow's `db:rls` step. Will be missing in prod post-publish. |
| **Unrelated schema changes** | CREATE `profiles` (cannot confirm if used by any current feature without further inspection) | CREATE `profiles` |

**The user's concern is well-founded: this is much more than the SIF Phase 2 changes.** A multi-month worth of multi-tenant groundwork has accumulated in dev that has never been published. Publishing today would attempt all of it in one shot.

---

## 4. Per-table impact for `tenant_id` additions

All 24 ALTERs request `tenant_id VARCHAR NOT NULL REFERENCES tenants(id)` with **no DEFAULT**. PostgreSQL will reject `ADD COLUMN ... NOT NULL` on any table that has at least one row unless a default (or `USING` backfill) is supplied. Replit Publish does not synthesize backfills.

| Table | Prod rows | `tenant_id` already exists? | Has NULL `tenant_id`? | NOT NULL would fail? | Backfill required |
|---|---:|---|---|---|---|
| ai_insights | 3 | no | n/a | **YES** | set all 3 to Default Workspace id |
| audit_events | 0 | no | n/a | no | none |
| catalysts | 0 | no | n/a | no | none |
| debt_funds | 32 | no | n/a | **YES** | set all 32 to Default Workspace id |
| decisions | 0 | no | n/a | no | none |
| entities | 14 | no | n/a | **YES** | set all 14 to Default Workspace id |
| fixed_income_holdings | 1 | no | n/a | **YES** | set the 1 row to Default Workspace id |
| goals | 0 | no | n/a | no | none |
| insurance_policies | 1 | no | n/a | **YES** | set the 1 row to Default Workspace id |
| manual_portfolios | 1 | no | n/a | **YES** | set the 1 row to Default Workspace id |
| mf_performance_trackers | 2 | no | n/a | **YES** | set all 2 to Default Workspace id |
| mf_portfolio_snapshots | 2 | no | n/a | **YES** | set all 2 to Default Workspace id |
| mutual_fund_data | 44 | no | n/a | **YES** | set all 44 to Default Workspace id |
| notes | 0 | no | n/a | no | none |
| peers | 162 | no | n/a | **YES** | set all 162 to Default Workspace id |
| portfolios | 16 | no | n/a | **YES** | set all 16 to Default Workspace id |
| private_equity_funds | 2 | no | n/a | **YES** | set all 2 to Default Workspace id |
| private_investments | 11 | no | n/a | **YES** | set all 11 to Default Workspace id |
| rebalance_targets | 0 | no | n/a | no | none |
| researched_equities | 0 | no | n/a | no | none |
| simulation_portfolios | 0 | no | n/a | no | none |
| themes | 7 | no | n/a | **YES** | set all 7 to Default Workspace id |
| triggers | 0 | no | n/a | no | none |
| watchlist | 0 | no | n/a | no | none |

**14 of 24 tables would fail the publish migration. 0 of 24 already have `tenant_id` in prod.**

Special cases:
- `mutual_fund_data` — global market data with rows owned by the system but the dev schema marks `tenant_id` as nullable. The diff is therefore `ADD COLUMN tenant_id VARCHAR REFERENCES tenants(id)` (no NOT NULL). Safe to apply, but means 44 prod rows will have `tenant_id = NULL` — confirm that's the intended model for shared market data.
- `audit_logs` — nullable `tenant_id` (system actions allowed). Safe.

---

## 5. Production state — what's already there

| Object | Present in prod? |
|---|---|
| `tenants` table | **No** |
| `Default Workspace` tenant row | **No** (table doesn't exist) |
| `tenant_members` table | **No** |
| `tenant_invitations` table | **No** |
| `tenant_settings` table | **No** |
| Ashok user record | **Yes** — id `c06e9493-9ccd-4578-aa88-276bed0fa12c`, username `ashok` (lowercase in prod, capital `Ashok` in dev — note casing difference) |
| `users.is_system_admin` column | **No** |
| Ashok as system admin | N/A — column doesn't exist yet |
| Ashok as tenant owner | N/A — table doesn't exist yet |
| Existing RLS policies (any table) | **None** — `pg_policies` is empty; `pg_tables.rowsecurity = false` on every public table |

Prod users currently: 6 (`ashok`, `Chitra`, `Varun`, `Vinod`, `hiremathvarun@gmail.com`, `pranaymangharam`).

⚠️ **Casing mismatch**: dev has `Ashok`, prod has `ashok`. Any backfill that looks up the owner by exact username must be case-insensitive (`LOWER(username) = 'ashok'`).

---

## 6. Safe production migration plan

This is a plan **for you (or Replit) to apply manually if/when you decide to publish.** The agent will not execute any of it without your explicit approval.

### Step 0 — Backup
Replit takes a snapshot of the production database immediately before any publish-time schema apply. Before clicking Publish:
- Open the Production database tab → **create an explicit on-demand backup** so you have a named restore point separate from the auto-snapshot.
- Note the timestamp.

### Step 1 — Pre-check SQL (read-only, against prod)
Run these against prod to re-confirm the audit is still accurate at the moment of publish. Each should return exactly the values shown.

```sql
-- (a) Tenants infrastructure absent
SELECT EXISTS(SELECT 1 FROM information_schema.tables
              WHERE table_schema='public' AND table_name='tenants') AS tenants_exists;
-- expect: f

-- (b) Ashok present (case-insensitive)
SELECT id, username FROM users WHERE LOWER(username) = 'ashok';
-- expect: 1 row

-- (c) No table already has tenant_id
SELECT COUNT(*) FROM information_schema.columns
WHERE table_schema='public' AND column_name='tenant_id';
-- expect: 0

-- (d) Row counts on tables that will get NOT NULL tenant_id
SELECT 'ai_insights' t, COUNT(*) FROM ai_insights UNION ALL
SELECT 'debt_funds', COUNT(*) FROM debt_funds UNION ALL
SELECT 'entities', COUNT(*) FROM entities UNION ALL
SELECT 'fixed_income_holdings', COUNT(*) FROM fixed_income_holdings UNION ALL
SELECT 'insurance_policies', COUNT(*) FROM insurance_policies UNION ALL
SELECT 'manual_portfolios', COUNT(*) FROM manual_portfolios UNION ALL
SELECT 'mf_performance_trackers', COUNT(*) FROM mf_performance_trackers UNION ALL
SELECT 'mf_portfolio_snapshots', COUNT(*) FROM mf_portfolio_snapshots UNION ALL
SELECT 'peers', COUNT(*) FROM peers UNION ALL
SELECT 'portfolios', COUNT(*) FROM portfolios UNION ALL
SELECT 'private_equity_funds', COUNT(*) FROM private_equity_funds UNION ALL
SELECT 'private_investments', COUNT(*) FROM private_investments UNION ALL
SELECT 'themes', COUNT(*) FROM themes;
```

### Step 2 — The actual safe order

The Replit Publish diff applies statements in dependency order but **does not insert any backfill steps**. So the safe sequence cannot run in one shot. Two viable paths:

#### Option A (recommended) — Split into two publishes

**Publish #1 — Foundation only.** Temporarily edit `shared/schema.ts` in dev so the 24 tables that need `tenant_id` declare it as **nullable** (drop `.notNull()` from the `tenantId` column). Then `npm run db:push` against dev, verify, and Publish. The diff applied to prod will:

1. CREATE `tenants`, `tenant_members`, `tenant_invitations`, `tenant_settings`, `audit_logs`, `profiles`, all 5 `sif_*` tables.
2. ALTER `users` to add `is_system_admin BOOLEAN NOT NULL DEFAULT false`.
3. ALTER 24 tables to add `tenant_id VARCHAR REFERENCES tenants(id)` **without** `NOT NULL`. Safe on populated tables.

**Then run the backfill script manually against prod** (see "Backfill SQL" below).

**Publish #2 — Tighten constraints.** Re-add `.notNull()` to `tenantId` on all 24 columns, `db:push` in dev, verify, and Publish again. Now prod has values for every row, so `SET NOT NULL` succeeds.

#### Option B — Backfill via Publish's "overwrite data" option
The Publish UI offers "overwrite data" (replaces prod data wholesale with dev data). For this app it is **not advisable** — prod has 6 real users and substantive holdings/portfolio data; dev does not mirror that. Do **not** pick this option unless you're consciously discarding prod data.

### Step 3 — Backfill SQL (run manually against prod after Publish #1, before Publish #2)

```sql
-- 1. Create the default tenant
INSERT INTO tenants (id, name, slug, plan, status)
VALUES (gen_random_uuid(), 'Default Workspace', 'default-workspace', 'free', 'active');

-- 2. Mark Ashok as system admin and owner of the default tenant
WITH t AS (SELECT id FROM tenants WHERE slug = 'default-workspace'),
     u AS (SELECT id FROM users WHERE LOWER(username) = 'ashok')
UPDATE users SET is_system_admin = true
WHERE id = (SELECT id FROM u);

INSERT INTO tenant_members (tenant_id, user_id, role, status, joined_at)
SELECT t.id, u.id, 'owner', 'active', now()
FROM (SELECT id FROM tenants WHERE slug='default-workspace') t,
     (SELECT id FROM users WHERE LOWER(username)='ashok') u;

-- 3. Backfill tenant_id on every existing tenant-owned row
--    (run inside a single transaction)
BEGIN;
WITH t AS (SELECT id FROM tenants WHERE slug='default-workspace')
UPDATE ai_insights              SET tenant_id = (SELECT id FROM t) WHERE tenant_id IS NULL;
WITH t AS (SELECT id FROM tenants WHERE slug='default-workspace')
UPDATE debt_funds               SET tenant_id = (SELECT id FROM t) WHERE tenant_id IS NULL;
WITH t AS (SELECT id FROM tenants WHERE slug='default-workspace')
UPDATE entities                 SET tenant_id = (SELECT id FROM t) WHERE tenant_id IS NULL;
WITH t AS (SELECT id FROM tenants WHERE slug='default-workspace')
UPDATE fixed_income_holdings    SET tenant_id = (SELECT id FROM t) WHERE tenant_id IS NULL;
WITH t AS (SELECT id FROM tenants WHERE slug='default-workspace')
UPDATE insurance_policies       SET tenant_id = (SELECT id FROM t) WHERE tenant_id IS NULL;
WITH t AS (SELECT id FROM tenants WHERE slug='default-workspace')
UPDATE manual_portfolios        SET tenant_id = (SELECT id FROM t) WHERE tenant_id IS NULL;
WITH t AS (SELECT id FROM tenants WHERE slug='default-workspace')
UPDATE mf_performance_trackers  SET tenant_id = (SELECT id FROM t) WHERE tenant_id IS NULL;
WITH t AS (SELECT id FROM tenants WHERE slug='default-workspace')
UPDATE mf_portfolio_snapshots   SET tenant_id = (SELECT id FROM t) WHERE tenant_id IS NULL;
WITH t AS (SELECT id FROM tenants WHERE slug='default-workspace')
UPDATE peers                    SET tenant_id = (SELECT id FROM t) WHERE tenant_id IS NULL;
WITH t AS (SELECT id FROM tenants WHERE slug='default-workspace')
UPDATE portfolios               SET tenant_id = (SELECT id FROM t) WHERE tenant_id IS NULL;
WITH t AS (SELECT id FROM tenants WHERE slug='default-workspace')
UPDATE private_equity_funds     SET tenant_id = (SELECT id FROM t) WHERE tenant_id IS NULL;
WITH t AS (SELECT id FROM tenants WHERE slug='default-workspace')
UPDATE private_investments      SET tenant_id = (SELECT id FROM t) WHERE tenant_id IS NULL;
WITH t AS (SELECT id FROM tenants WHERE slug='default-workspace')
UPDATE themes                   SET tenant_id = (SELECT id FROM t) WHERE tenant_id IS NULL;
-- Decide separately whether the 5 other users (Chitra, Varun, Vinod, hiremathvarun@gmail.com, pranaymangharam) should be invited as members of Default Workspace, or each get their own tenant. The app needs at least one tenant_members row per user for them to access anything tenant-owned.
COMMIT;

-- 4. Verify no NULLs remain
SELECT 'ai_insights' AS t, COUNT(*) FROM ai_insights WHERE tenant_id IS NULL
UNION ALL SELECT 'debt_funds', COUNT(*) FROM debt_funds WHERE tenant_id IS NULL
UNION ALL SELECT 'entities', COUNT(*) FROM entities WHERE tenant_id IS NULL
UNION ALL SELECT 'fixed_income_holdings', COUNT(*) FROM fixed_income_holdings WHERE tenant_id IS NULL
UNION ALL SELECT 'insurance_policies', COUNT(*) FROM insurance_policies WHERE tenant_id IS NULL
UNION ALL SELECT 'manual_portfolios', COUNT(*) FROM manual_portfolios WHERE tenant_id IS NULL
UNION ALL SELECT 'mf_performance_trackers', COUNT(*) FROM mf_performance_trackers WHERE tenant_id IS NULL
UNION ALL SELECT 'mf_portfolio_snapshots', COUNT(*) FROM mf_portfolio_snapshots WHERE tenant_id IS NULL
UNION ALL SELECT 'peers', COUNT(*) FROM peers WHERE tenant_id IS NULL
UNION ALL SELECT 'portfolios', COUNT(*) FROM portfolios WHERE tenant_id IS NULL
UNION ALL SELECT 'private_equity_funds', COUNT(*) FROM private_equity_funds WHERE tenant_id IS NULL
UNION ALL SELECT 'private_investments', COUNT(*) FROM private_investments WHERE tenant_id IS NULL
UNION ALL SELECT 'themes', COUNT(*) FROM themes WHERE tenant_id IS NULL;
-- expect: every row's count = 0
```

### Step 4 — Verification SQL (after Publish #2)

```sql
-- (a) All 24 columns are now NOT NULL
SELECT table_name, is_nullable FROM information_schema.columns
WHERE table_schema='public' AND column_name='tenant_id'
ORDER BY 1;
-- expect: every is_nullable = 'NO' (except mutual_fund_data + audit_logs which are intentionally nullable)

-- (b) Ashok wired up correctly
SELECT u.username, u.is_system_admin, tm.role, t.name
FROM users u
JOIN tenant_members tm ON tm.user_id = u.id
JOIN tenants t ON t.id = tm.tenant_id
WHERE LOWER(u.username) = 'ashok';

-- (c) SIF Phase 2 tables present and empty
SELECT 'sif_master' AS t, COUNT(*) FROM sif_master
UNION ALL SELECT 'sif_nav_history', COUNT(*) FROM sif_nav_history
UNION ALL SELECT 'sif_holdings_disclosure', COUNT(*) FROM sif_holdings_disclosure
UNION ALL SELECT 'sif_disclosure_event', COUNT(*) FROM sif_disclosure_event
UNION ALL SELECT 'sif_manager_history', COUNT(*) FROM sif_manager_history;

-- (d) RLS is intentionally absent in prod (until you decide to run db:rls)
SELECT COUNT(*) FROM pg_policies WHERE schemaname='public';
-- expect: 0 — and that is by design unless you separately apply RLS
```

### Step 5 — Rollback plan

1. **Before Publish #1**: nothing to roll back. The Publish UI lets you cancel without applying.
2. **If Publish #1 fails partway**: restore from the on-demand backup taken in Step 0. Then investigate which statement failed and adjust the schema dev-side.
3. **If the backfill SQL goes wrong**: it runs in `BEGIN; ... COMMIT;` — `ROLLBACK;` undoes it. If you've already committed, restore from the on-demand backup.
4. **If Publish #2 fails on `SET NOT NULL`**: that means some rows still have NULL `tenant_id`. Re-run the verification query in Step 3 (4), find the missing rows, backfill them, retry.
5. **Full rollback to pre-publish state**: Replit's auto-snapshot taken right before publish is restorable from the Production database tab.

### Step 6 — Decide on RLS for prod (separate from this audit)

`scripts/applyRlsPolicies.ts` reads `DATABASE_URL` and applies policies to whatever database that points at. The deployment workflow does **not** run it, so prod will not have RLS after publish. If you want RLS in prod, you'll need to run it deliberately against the prod connection (e.g. via a one-off Replit shell with prod credentials in env). This is out of scope for this audit — flagging for your decision.

---

## 7. Is it safe to publish now?

**No.** Publishing right now will fail mid-migration on the first populated table that gets a `NOT NULL tenant_id` `ADD COLUMN` without a default. Even before failure, the partially-applied migration would leave production in a half-tenant state that is hard to reason about.

Safe-to-publish checklist:

- [ ] Production on-demand backup taken (Step 0)
- [ ] Pre-check SQL re-confirmed (Step 1)
- [ ] **Schema in dev temporarily relaxed**: `tenantId` declared nullable on all 24 affected tables, `db:push` re-run in dev (Step 2 Option A)
- [ ] Publish #1 (foundation only) completed without errors
- [ ] Backfill SQL run against prod, all NULL checks pass (Step 3)
- [ ] Schema in dev tightened back to `.notNull()`, `db:push` re-run
- [ ] Publish #2 completed without errors
- [ ] Verification SQL passes (Step 4)
- [ ] Decision made about RLS in prod (Step 6)
- [ ] Decision made about the 5 non-Ashok users — single shared `Default Workspace`, or one tenant each

Only when every box is checked is it safe to call the production migration complete.

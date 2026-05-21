# Step 2 — Production Backfill Plan (post Publish #1)

**Status:** Draft for user approval. **Nothing has been executed.**
**Scope:** Production database only. Data backfill via `UPDATE`/`INSERT`. No DDL. No Publish.
**Date prepared:** May 21, 2026, after Publish #1 completed at checkpoint `a4948c22`.

---

## 1. Production schema status (verified read-only)

### 1a. New tables — all created ✅
All 11 expected new tables exist in `public`:

| Table | Present |
|---|---|
| `tenants` | ✅ |
| `tenant_members` | ✅ |
| `tenant_invitations` | ✅ |
| `tenant_settings` | ✅ |
| `profiles` | ✅ |
| `audit_logs` | ✅ |
| `sif_master` | ✅ |
| `sif_nav_history` | ✅ |
| `sif_holdings_disclosure` | ✅ |
| `sif_disclosure_event` | ✅ |
| `sif_manager_history` | ✅ |

### 1b. `users.is_system_admin` — present ✅
```
column_name      data_type   is_nullable   column_default
is_system_admin  boolean     NO            false
```
Existing 6 users were backfilled with `false` by the column default. ✅

### 1c. `tenant_id` columns — all 28 tables correct ✅

| Table | tenant_id nullable | Expected | OK |
|---|---|---|---|
| `entities` | YES | YES | ✅ |
| `portfolios` | YES | YES | ✅ |
| `peers` | YES | YES | ✅ |
| `themes` | YES | YES | ✅ |
| `private_investments` | YES | YES | ✅ |
| `private_equity_funds` | YES | YES | ✅ |
| `mf_portfolio_snapshots` | YES | YES | ✅ |
| `mf_performance_trackers` | YES | YES | ✅ |
| `ai_insights` | YES | YES | ✅ |
| `debt_funds` | YES | YES | ✅ |
| `insurance_policies` | YES | YES | ✅ |
| `fixed_income_holdings` | YES | YES | ✅ |
| `manual_portfolios` | YES | YES | ✅ |
| `mutual_fund_data` | YES | YES (global, nullable by design) | ✅ |
| `audit_logs` | YES | YES (nullable by design) | ✅ |
| `notes` | NO | NO (was empty) | ✅ |
| `catalysts` | NO | NO (was empty) | ✅ |
| `triggers` | NO | NO (was empty) | ✅ |
| `decisions` | NO | NO (was empty) | ✅ |
| `watchlist` | NO | NO (was empty) | ✅ |
| `simulation_portfolios` | NO | NO (was empty) | ✅ |
| `goals` | NO | NO (was empty) | ✅ |
| `rebalance_targets` | NO | NO (was empty) | ✅ |
| `audit_events` | NO | NO (was empty) | ✅ |
| `researched_equities` | NO | NO (was empty) | ✅ |
| `tenant_members` | NO | NO | ✅ |
| `tenant_invitations` | NO | NO | ✅ |
| `tenant_settings` | NO | NO | ✅ |

### 1d. ⚠️ RLS policies in production — UNEXPECTED FINDING

The pre-publish audit assumed prod had **no** RLS policies. Re-check now shows **28 policies on 7 tables**:

```
catalysts          → 4 policies (select/insert/update/delete)
decisions          → 4 policies
goals              → 4 policies
notes              → 4 policies
rebalance_targets  → 4 policies
triggers           → 4 policies
watchlist          → 4 policies
```

**Why this happened (most likely):** the prod database was pre-seeded with RLS at some earlier point (Publish carries over RLS state set previously, OR the prod DB was at some point used as a dev database before being promoted). I have not investigated the history.

**Impact on this backfill:** **none.** All 7 RLS-enabled tables have **zero rows** in prod, so the backfill issues no UPDATE against them. The Default Workspace inserts (tenants/profiles/tenant_members/tenant_settings) are on tables that do **not** have RLS. The 13 tables that need an UPDATE are not RLS-enabled.

**Impact for future:** RLS-enforced session variables (e.g. `app.active_tenant_id`) must be set by app code before any user-scoped write on those 7 tables happens in prod. That work is already done in earlier merged tenant-routing tasks — not in scope here.

**Action requested:** none in this plan. Just flagging deviation from the audit.

### 1e. Tenant infrastructure row counts — clean slate ✅
```
tenants          0
tenant_members   0
tenant_invitations (not queried; will be 0)
tenant_settings  0
profiles         0
audit_logs       0
```

---

## 2. Production users

| id | username | is_system_admin |
|---|---|---|
| `64038c0c-2925-4ea4-afef-8e3afd5d13ea` | `Chitra` | false |
| `930ea21c-47c6-49b2-a724-ab353c51e528` | `Varun` | false |
| `8cd023b5-4c14-478a-9d0a-3ebbcdb18023` | `Vinod` | false |
| `c06e9493-9ccd-4578-aa88-276bed0fa12c` | `ashok` | false |
| `c9cb2662-9c18-4836-b3eb-cd89a004a565` | `hiremathvarun@gmail.com` | false |
| `ba47a0b6-6dc3-4f7d-83e0-9ec53bb61b7f` | `pranaymangharam` | false |

The `users` table has no `email` column in prod — `username` is the only identifier (one user happens to use an email address as their username). All 6 users currently have `is_system_admin = false`.

---

## 3. Ashok identification — UNAMBIGUOUS ✅

```sql
SELECT id, username FROM users WHERE LOWER(username) = 'ashok';
-- c06e9493-9ccd-4578-aa88-276bed0fa12c | ashok
```
- Exactly **one** match.
- Username is **lowercase `ashok`** in prod (matches the pre-publish audit; note dev had `Ashok`).
- No ambiguity, no second account. Safe to set as owner + system admin.

**Plan uses `LOWER(username) = 'ashok'` everywhere** so the SQL is case-safe regardless of any future username casing.

---

## 4. Default Workspace backfill SQL

Wrapped in a single transaction. All inserts are idempotent (`ON CONFLICT DO NOTHING` and `WHERE NOT EXISTS`).

```sql
BEGIN;

-- 4.1 Create Default Workspace if missing
INSERT INTO tenants (id, name, slug, plan, status)
VALUES (gen_random_uuid(), 'Default Workspace', 'default', 'free', 'active')
ON CONFLICT (slug) DO NOTHING;

-- 4.2 Create profile rows for every user that doesn't already have one
INSERT INTO profiles (user_id)
SELECT u.id
FROM users u
LEFT JOIN profiles p ON p.user_id = u.id
WHERE p.id IS NULL;

-- 4.3 Add every user to Default Workspace as a member if missing
--     Ashok = 'owner', everyone else = 'admin'
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
INSERT INTO tenant_members (tenant_id, user_id, role, status, joined_at)
SELECT
  ws.id,
  u.id,
  CASE WHEN LOWER(u.username) = 'ashok' THEN 'owner' ELSE 'admin' END,
  'active',
  NOW()
FROM users u CROSS JOIN ws
LEFT JOIN tenant_members tm
       ON tm.tenant_id = ws.id AND tm.user_id = u.id
WHERE tm.id IS NULL;

-- 4.4 Create the tenant_settings row for Default Workspace if missing
INSERT INTO tenant_settings (tenant_id, settings_json)
SELECT id, '{}'::jsonb
FROM tenants
WHERE slug = 'default'
ON CONFLICT (tenant_id) DO NOTHING;

-- 4.5 Promote Ashok to system admin; leave everyone else as-is
UPDATE users
SET is_system_admin = true
WHERE LOWER(username) = 'ashok' AND is_system_admin = false;

COMMIT;
```

Expected row deltas:
- `tenants`: 0 → 1
- `profiles`: 0 → 6
- `tenant_members`: 0 → 6 (1 owner + 5 admin)
- `tenant_settings`: 0 → 1
- `users.is_system_admin = true` count: 0 → 1 (ashok only)

---

## 5. `tenant_id` backfill SQL

Wrapped in a separate single transaction. Run **only after** §4 succeeds (Default Workspace must exist).

The same workspace lookup is used in every statement so all rows land in the same tenant. Each `UPDATE` is intentionally bounded by `WHERE tenant_id IS NULL` so re-running is a no-op.

```sql
BEGIN;

-- All 13 populated tables — assign every NULL tenant_id row to Default Workspace
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE entities                 SET tenant_id = (SELECT id FROM ws) WHERE tenant_id IS NULL;  -- expect 14
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE portfolios               SET tenant_id = (SELECT id FROM ws) WHERE tenant_id IS NULL;  -- expect 16
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE peers                    SET tenant_id = (SELECT id FROM ws) WHERE tenant_id IS NULL;  -- expect 162
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE themes                   SET tenant_id = (SELECT id FROM ws) WHERE tenant_id IS NULL;  -- expect 7
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE private_investments      SET tenant_id = (SELECT id FROM ws) WHERE tenant_id IS NULL;  -- expect 11
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE private_equity_funds     SET tenant_id = (SELECT id FROM ws) WHERE tenant_id IS NULL;  -- expect 2
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE mf_portfolio_snapshots   SET tenant_id = (SELECT id FROM ws) WHERE tenant_id IS NULL;  -- expect 2
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE mf_performance_trackers  SET tenant_id = (SELECT id FROM ws) WHERE tenant_id IS NULL;  -- expect 2
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE ai_insights              SET tenant_id = (SELECT id FROM ws) WHERE tenant_id IS NULL;  -- expect 3
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE debt_funds               SET tenant_id = (SELECT id FROM ws) WHERE tenant_id IS NULL;  -- expect 32
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE insurance_policies       SET tenant_id = (SELECT id FROM ws) WHERE tenant_id IS NULL;  -- expect 1
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE fixed_income_holdings    SET tenant_id = (SELECT id FROM ws) WHERE tenant_id IS NULL;  -- expect 1
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE manual_portfolios        SET tenant_id = (SELECT id FROM ws) WHERE tenant_id IS NULL;  -- expect 1

COMMIT;
```

**Total rows updated: 254.**

### Per-table audit (current prod state)

| Table | Rows | NULL tenant_id | Will update | After |
|---|---:|---:|---:|---:|
| entities | 14 | 14 | 14 | 0 nulls |
| portfolios | 16 | 16 | 16 | 0 nulls |
| peers | 162 | 162 | 162 | 0 nulls |
| themes | 7 | 7 | 7 | 0 nulls |
| private_investments | 11 | 11 | 11 | 0 nulls |
| private_equity_funds | 2 | 2 | 2 | 0 nulls |
| mf_portfolio_snapshots | 2 | 2 | 2 | 0 nulls |
| mf_performance_trackers | 2 | 2 | 2 | 0 nulls |
| ai_insights | 3 | 3 | 3 | 0 nulls |
| debt_funds | 32 | 32 | 32 | 0 nulls |
| insurance_policies | 1 | 1 | 1 | 0 nulls |
| fixed_income_holdings | 1 | 1 | 1 | 0 nulls |
| manual_portfolios | 1 | 1 | 1 | 0 nulls |
| **Total** | **254** | **254** | **254** | **0** |

### Tables intentionally **NOT** updated (per prior plans / classification)

| Table | Rows | NULL tenant_id | Why skipped |
|---|---:|---:|---|
| `mutual_fund_data` | 44 | 44 | Public/global catalog data — `tenant_id` stays nullable. Audit §6 explicitly excluded this table. |
| `audit_logs` | 0 | 0 | Nullable by design (system-level events may have no tenant). Currently empty anyway. |
| `notes`, `catalysts`, `triggers`, `decisions`, `watchlist`, `simulation_portfolios`, `goals`, `rebalance_targets`, `audit_events`, `researched_equities` | 0 | n/a | These are the 10 zero-row tables that kept `NOT NULL`. Nothing to backfill. |

---

## 6. Verification SQL (run after both transactions)

```sql
-- 6.1 Default Workspace exists exactly once
SELECT id, name, slug, plan, status FROM tenants WHERE slug = 'default';
-- expect: 1 row, name = 'Default Workspace'

-- 6.2 Ashok is owner of Default Workspace
SELECT u.username, tm.role, tm.status
FROM tenant_members tm
JOIN users u   ON u.id = tm.user_id
JOIN tenants t ON t.id = tm.tenant_id
WHERE t.slug = 'default' AND LOWER(u.username) = 'ashok';
-- expect: 1 row, role = 'owner', status = 'active'

-- 6.3 Ashok is the only system admin
SELECT username, is_system_admin FROM users WHERE is_system_admin = true;
-- expect: 1 row — ashok

-- 6.4 Every user has a profile
SELECT u.id, u.username
FROM users u LEFT JOIN profiles p ON p.user_id = u.id
WHERE p.id IS NULL;
-- expect: 0 rows

-- 6.5 Every user is a member of Default Workspace
SELECT u.username
FROM users u
WHERE NOT EXISTS (
  SELECT 1 FROM tenant_members tm
  JOIN tenants t ON t.id = tm.tenant_id
  WHERE tm.user_id = u.id AND t.slug = 'default'
);
-- expect: 0 rows

-- 6.6 Member roles: exactly 1 owner + 5 admins, 0 viewers
SELECT role, COUNT(*) FROM tenant_members tm
JOIN tenants t ON t.id = tm.tenant_id
WHERE t.slug = 'default' GROUP BY role ORDER BY role;
-- expect: admin=5, owner=1

-- 6.7 All 13 expected business tables have ZERO null tenant_id rows
SELECT 'entities'                AS t, COUNT(*) FILTER (WHERE tenant_id IS NULL) AS nulls FROM entities
UNION ALL SELECT 'portfolios',               COUNT(*) FILTER (WHERE tenant_id IS NULL) FROM portfolios
UNION ALL SELECT 'peers',                    COUNT(*) FILTER (WHERE tenant_id IS NULL) FROM peers
UNION ALL SELECT 'themes',                   COUNT(*) FILTER (WHERE tenant_id IS NULL) FROM themes
UNION ALL SELECT 'private_investments',      COUNT(*) FILTER (WHERE tenant_id IS NULL) FROM private_investments
UNION ALL SELECT 'private_equity_funds',     COUNT(*) FILTER (WHERE tenant_id IS NULL) FROM private_equity_funds
UNION ALL SELECT 'mf_portfolio_snapshots',   COUNT(*) FILTER (WHERE tenant_id IS NULL) FROM mf_portfolio_snapshots
UNION ALL SELECT 'mf_performance_trackers',  COUNT(*) FILTER (WHERE tenant_id IS NULL) FROM mf_performance_trackers
UNION ALL SELECT 'ai_insights',              COUNT(*) FILTER (WHERE tenant_id IS NULL) FROM ai_insights
UNION ALL SELECT 'debt_funds',               COUNT(*) FILTER (WHERE tenant_id IS NULL) FROM debt_funds
UNION ALL SELECT 'insurance_policies',       COUNT(*) FILTER (WHERE tenant_id IS NULL) FROM insurance_policies
UNION ALL SELECT 'fixed_income_holdings',    COUNT(*) FILTER (WHERE tenant_id IS NULL) FROM fixed_income_holdings
UNION ALL SELECT 'manual_portfolios',        COUNT(*) FILTER (WHERE tenant_id IS NULL) FROM manual_portfolios
ORDER BY 1;
-- expect: every row's nulls = 0

-- 6.8 Row counts unchanged (must match pre-backfill snapshot)
SELECT 'entities' AS t, COUNT(*) FROM entities
UNION ALL SELECT 'portfolios', COUNT(*) FROM portfolios
UNION ALL SELECT 'peers', COUNT(*) FROM peers
UNION ALL SELECT 'themes', COUNT(*) FROM themes
UNION ALL SELECT 'private_investments', COUNT(*) FROM private_investments
UNION ALL SELECT 'private_equity_funds', COUNT(*) FROM private_equity_funds
UNION ALL SELECT 'mf_portfolio_snapshots', COUNT(*) FROM mf_portfolio_snapshots
UNION ALL SELECT 'mf_performance_trackers', COUNT(*) FROM mf_performance_trackers
UNION ALL SELECT 'ai_insights', COUNT(*) FROM ai_insights
UNION ALL SELECT 'debt_funds', COUNT(*) FROM debt_funds
UNION ALL SELECT 'insurance_policies', COUNT(*) FROM insurance_policies
UNION ALL SELECT 'fixed_income_holdings', COUNT(*) FROM fixed_income_holdings
UNION ALL SELECT 'manual_portfolios', COUNT(*) FROM manual_portfolios
ORDER BY 1;
-- expect: 14, 16, 162, 7, 11, 2, 2, 2, 3, 32, 1, 1, 1 (totals: 254)

-- 6.9 SIF global tables exist (and are still empty in prod, as expected)
SELECT 'sif_master' AS t, COUNT(*) FROM sif_master
UNION ALL SELECT 'sif_nav_history', COUNT(*) FROM sif_nav_history
UNION ALL SELECT 'sif_holdings_disclosure', COUNT(*) FROM sif_holdings_disclosure
UNION ALL SELECT 'sif_disclosure_event', COUNT(*) FROM sif_disclosure_event
UNION ALL SELECT 'sif_manager_history', COUNT(*) FROM sif_manager_history
ORDER BY 1;
-- expect: every row's count = 0 (SIF prod seeding is a separate later task)

-- 6.10 No NEW RLS policies were created by this backfill
SELECT schemaname, tablename, COUNT(*) AS policies
FROM pg_policies WHERE schemaname='public'
GROUP BY 1,2 ORDER BY 1,2;
-- expect: identical to pre-backfill — 7 tables × 4 policies = 28 total
-- (catalysts, decisions, goals, notes, rebalance_targets, triggers, watchlist)
-- If any additional table appears here, STOP and report.
```

---

## 7. Rollback SQL

The backfill is a pure data change. Rollback restores the pre-backfill data state without touching schema.

> Each transaction below is **destructive of the backfill data** and must be the explicit, deliberate response to a discovered problem. Take a prod backup first.

### 7a. Roll back the `tenant_id` UPDATEs (§5)

```sql
BEGIN;

WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE entities                 SET tenant_id = NULL WHERE tenant_id = (SELECT id FROM ws);
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE portfolios               SET tenant_id = NULL WHERE tenant_id = (SELECT id FROM ws);
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE peers                    SET tenant_id = NULL WHERE tenant_id = (SELECT id FROM ws);
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE themes                   SET tenant_id = NULL WHERE tenant_id = (SELECT id FROM ws);
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE private_investments      SET tenant_id = NULL WHERE tenant_id = (SELECT id FROM ws);
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE private_equity_funds     SET tenant_id = NULL WHERE tenant_id = (SELECT id FROM ws);
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE mf_portfolio_snapshots   SET tenant_id = NULL WHERE tenant_id = (SELECT id FROM ws);
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE mf_performance_trackers  SET tenant_id = NULL WHERE tenant_id = (SELECT id FROM ws);
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE ai_insights              SET tenant_id = NULL WHERE tenant_id = (SELECT id FROM ws);
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE debt_funds               SET tenant_id = NULL WHERE tenant_id = (SELECT id FROM ws);
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE insurance_policies       SET tenant_id = NULL WHERE tenant_id = (SELECT id FROM ws);
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE fixed_income_holdings    SET tenant_id = NULL WHERE tenant_id = (SELECT id FROM ws);
WITH ws AS (SELECT id FROM tenants WHERE slug = 'default')
UPDATE manual_portfolios        SET tenant_id = NULL WHERE tenant_id = (SELECT id FROM ws);

COMMIT;
```

This only nulls rows currently pointing to Default Workspace; any other tenant assignments would be preserved. (There are none at this stage.)

### 7b. Roll back the Default Workspace inserts (§4) — only if §7a ran first

```sql
BEGIN;
UPDATE users SET is_system_admin = false WHERE LOWER(username) = 'ashok';
DELETE FROM tenant_settings WHERE tenant_id IN (SELECT id FROM tenants WHERE slug = 'default');
DELETE FROM tenant_members  WHERE tenant_id IN (SELECT id FROM tenants WHERE slug = 'default');
DELETE FROM profiles;  -- safe only because table is empty pre-backfill
DELETE FROM tenants WHERE slug = 'default';  -- FK on tenant_settings/tenant_members already cleaned
COMMIT;
```

`profiles` has no FK to tenants; we delete all rows because pre-backfill it was empty. If you'd rather scope it, replace with the user IDs you want to clear.

**Do NOT** include schema rollback (no `ALTER TABLE ... DROP COLUMN`). Schema rollback would require a second risky Publish and isn't justified to undo a data-only backfill.

---

## 8. Exact order of execution

1. **(You)** Take an on-demand prod backup in Replit (named restore point).
2. **(Me)** Run §4 — Default Workspace + profiles + tenant_members + tenant_settings + Ashok system-admin. Single transaction.
3. **(Me)** Spot-check: §6.1 + §6.2 + §6.3 + §6.4 + §6.5 + §6.6. If any check fails → STOP, do not proceed to §5, run §7b if needed.
4. **(Me)** Run §5 — 13 UPDATE statements assigning `tenant_id` to all NULL rows. Single transaction.
5. **(Me)** Run full verification §6 (every query, every section). Report results.
6. **(You)** Review verification output and authorise Step 3 (the second Publish to re-tighten `tenant_id NOT NULL` on the 13 loosened tables). Step 3 is a separate plan I'll draft only after you give the go-ahead.

---

## 9. Risk notes

| # | Risk | Likelihood | Mitigation |
|---|---|---|---|
| 1 | Backfill blocked by row-level security | None | None of the 13 UPDATE-target tables have RLS; the 7 RLS-enabled tables are zero-row. |
| 2 | Wrong user identified as Ashok | None | Only 1 row matches `LOWER(username)='ashok'`. SQL uses that exact predicate. |
| 3 | Re-running the backfill duplicates rows | None | All inserts use `ON CONFLICT` / `WHERE NOT EXISTS`; UPDATEs are bounded by `tenant_id IS NULL`. |
| 4 | mutual_fund_data accidentally updated | None | Not referenced anywhere in §4/§5. |
| 5 | audit_logs accidentally updated | None | Not referenced anywhere; empty in prod. |
| 6 | Prod users gain access they shouldn't | Low | All 5 non-Ashok users get `admin` role (per your spec) — full read/write but not owner. If you want any of them at `viewer`, say so before §4 runs. |
| 7 | New RLS policies created | None | No DDL, no `CREATE POLICY` in any SQL block. §6.10 verifies. |
| 8 | App regression because routes filter on `tenant_id` | Low | Old routes are unchanged; only new code paths require tenant filtering. After Step 2, every existing prod row has `tenant_id = Default Workspace`, so tenant-aware reads will continue to return the same data. |
| 9 | Step 3 (re-tighten NOT NULL) fails due to leftover NULLs | None | §6.7 verifies 0 nulls across all 13 tables before we plan Step 3. |
| 10 | Default Workspace slug `'default'` collides | None | `tenants` is empty in prod; no collision possible. |

---

## 10. Safety assessment — is it safe to run the backfill?

**Yes — safe to run after your approval, in the exact order above.**

- Schema state matches Step 1 expectations on every count (28 tables, 11 new tables, 1 column on users).
- 254 rows have a NULL `tenant_id` that will all be assigned to a single Default Workspace.
- All writes are idempotent and scoped; no destructive operations; no DDL.
- Both transactions are short and will complete in well under a second.
- The unexpected pre-existing RLS does **not** affect the backfill (zero-row tables only).

**Awaiting your approval to execute §4 and then §5.**

I will **not** run anything in this file until you explicitly say "proceed with Step 2 backfill" (or equivalent).

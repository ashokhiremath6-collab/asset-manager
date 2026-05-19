# Tenant-ID NOT NULL Migration Plan

**Date:** 2026-05-19  
**Status:** Plan only — do not execute without explicit approval.  
**Prerequisite phases:** PRE_RLS_READINESS_AUDIT, Phase 6B-5, Phase 6B-6, TENANT_ID_NOT_NULL_READINESS_AUDIT

---

## 1. Eligible Tables

### Already NOT NULL at DB level (no migration needed — 3 tables)

`drizzle-kit push` already enforced NOT NULL on these because `.notNull()` is already in `shared/schema.ts`.

| Table | DB is_nullable | Schema status |
|---|---|---|
| `tenant_invitations` | NO | `.notNull().references()` |
| `tenant_members` | NO | `.notNull().references()` |
| `tenant_settings` | NO | `.notNull().references()` |

### Eligible for NOT NULL migration (23 tables)

All have `is_nullable = YES` at the DB level, zero null rows, and all create routes now stamp `tenantId`.

| Table | Total Rows | Null tenant_id | Fixed in phase |
|---|---:|---:|---|
| `ai_insights` | 0 | 0 | 6B-5 (ai-insights/generate) |
| `audit_events` | 0 | 0 | 6B-6 (direct POST route) |
| `catalysts` | 0 | 0 | 6B-6 |
| `debt_funds` | 6 | 0 | 6B-5 (cas/import) |
| `decisions` | 0 | 0 | Pre-existing |
| `entities` | 0 | 0 | Pre-existing |
| `fixed_income_holdings` | 1 | 0 | 6B-5 (cas/import + POST) |
| `goals` | 0 | 0 | 6B-5 (PUT/DELETE guards) |
| `insurance_policies` | 1 | 0 | 6B-5 (cas/import + POST) |
| `manual_portfolios` | 0 | 0 | Pre-existing |
| `mf_performance_trackers` | 0 | 0 | Pre-existing |
| `mf_portfolio_snapshots` | 0 | 0 | Pre-existing |
| `notes` | 0 | 0 | Pre-existing |
| `peers` | 15 | 0 | 6B-6 |
| `portfolios` | 3 | 0 | 6B-5 (all 6 create paths) |
| `private_equity_funds` | 0 | 0 | Pre-existing |
| `private_investments` | 0 | 0 | Pre-existing |
| `rebalance_targets` | 0 | 0 | 6B-5 (PUT/DELETE guards) |
| `researched_equities` | 0 | 0 | Pre-existing |
| `simulation_portfolios` | 0 | 0 | Pre-existing |
| `themes` | 0 | 0 | Pre-existing |
| `triggers` | 0 | 0 | 6B-6 |
| `watchlist` | 0 | 0 | Pre-existing |

### Excluded from this migration (2 tables)

| Table | Reason |
|---|---|
| `mutual_fund_data` | Hybrid global-cache table. `upsertMutualFundData` is called from background bulk-metrics jobs and the unguarded `POST /api/mf/research-add` route without tenant context. Requires Phase 7 architecture decision: split into global cache + tenant overlay. |
| `audit_logs` | Schema uses `.references(() => tenants.id, { onDelete: "set null" })` intentionally. These records must survive tenant deletion. Permanently nullable by design — never make NOT NULL. |

---

## 2. Pre-Migration Verification SQL

Run all queries below and confirm every assertion passes before executing the migration.

```sql
-- ── 1. Confirm tenant_id column exists on all 23 eligible tables ─────────────
SELECT table_name, column_name, is_nullable
FROM information_schema.columns
WHERE table_name IN (
  'ai_insights','audit_events','catalysts','debt_funds','decisions',
  'entities','fixed_income_holdings','goals','insurance_policies',
  'manual_portfolios','mf_performance_trackers','mf_portfolio_snapshots',
  'notes','peers','portfolios','private_equity_funds','private_investments',
  'rebalance_targets','researched_equities','simulation_portfolios',
  'themes','triggers','watchlist'
)
AND column_name = 'tenant_id'
ORDER BY table_name;
-- Expected: 23 rows, all with is_nullable = YES

-- ── 2. Confirm zero null tenant_id rows across all 23 tables ─────────────────
SELECT 'ai_insights'             AS tbl, COUNT(*) AS null_count FROM ai_insights             WHERE tenant_id IS NULL
UNION ALL SELECT 'audit_events',          COUNT(*) FROM audit_events          WHERE tenant_id IS NULL
UNION ALL SELECT 'catalysts',             COUNT(*) FROM catalysts             WHERE tenant_id IS NULL
UNION ALL SELECT 'debt_funds',            COUNT(*) FROM debt_funds            WHERE tenant_id IS NULL
UNION ALL SELECT 'decisions',             COUNT(*) FROM decisions             WHERE tenant_id IS NULL
UNION ALL SELECT 'entities',              COUNT(*) FROM entities              WHERE tenant_id IS NULL
UNION ALL SELECT 'fixed_income_holdings', COUNT(*) FROM fixed_income_holdings WHERE tenant_id IS NULL
UNION ALL SELECT 'goals',                 COUNT(*) FROM goals                 WHERE tenant_id IS NULL
UNION ALL SELECT 'insurance_policies',    COUNT(*) FROM insurance_policies    WHERE tenant_id IS NULL
UNION ALL SELECT 'manual_portfolios',     COUNT(*) FROM manual_portfolios     WHERE tenant_id IS NULL
UNION ALL SELECT 'mf_performance_trackers', COUNT(*) FROM mf_performance_trackers WHERE tenant_id IS NULL
UNION ALL SELECT 'mf_portfolio_snapshots',  COUNT(*) FROM mf_portfolio_snapshots  WHERE tenant_id IS NULL
UNION ALL SELECT 'notes',                 COUNT(*) FROM notes                 WHERE tenant_id IS NULL
UNION ALL SELECT 'peers',                 COUNT(*) FROM peers                 WHERE tenant_id IS NULL
UNION ALL SELECT 'portfolios',            COUNT(*) FROM portfolios            WHERE tenant_id IS NULL
UNION ALL SELECT 'private_equity_funds',  COUNT(*) FROM private_equity_funds  WHERE tenant_id IS NULL
UNION ALL SELECT 'private_investments',   COUNT(*) FROM private_investments   WHERE tenant_id IS NULL
UNION ALL SELECT 'rebalance_targets',     COUNT(*) FROM rebalance_targets     WHERE tenant_id IS NULL
UNION ALL SELECT 'researched_equities',   COUNT(*) FROM researched_equities   WHERE tenant_id IS NULL
UNION ALL SELECT 'simulation_portfolios', COUNT(*) FROM simulation_portfolios WHERE tenant_id IS NULL
UNION ALL SELECT 'themes',                COUNT(*) FROM themes                WHERE tenant_id IS NULL
UNION ALL SELECT 'triggers',              COUNT(*) FROM triggers              WHERE tenant_id IS NULL
UNION ALL SELECT 'watchlist',             COUNT(*) FROM watchlist             WHERE tenant_id IS NULL
ORDER BY null_count DESC, tbl;
-- Expected: 23 rows, null_count = 0 for every row

-- ── 3. Confirm tenants table contains Default Workspace ──────────────────────
SELECT id, name, slug FROM tenants WHERE slug = 'default-workspace';
-- Expected: 1 row

-- ── 4. Confirm Ashok is owner of Default Workspace ───────────────────────────
SELECT u.username, tm.role, t.name AS tenant
FROM tenant_members tm
JOIN users u  ON tm.user_id   = u.id
JOIN tenants t ON tm.tenant_id = t.id
WHERE u.username = 'Ashok' AND tm.role = 'owner';
-- Expected: 1 row with role = owner

-- ── 5. Confirm excluded tables remain nullable ────────────────────────────────
SELECT table_name, is_nullable
FROM information_schema.columns
WHERE table_name IN ('mutual_fund_data','audit_logs')
  AND column_name = 'tenant_id';
-- Expected: 2 rows, both is_nullable = YES
```

**Pre-migration gate:** All five queries must return their expected results. If any query shows `null_count > 0`, abort and investigate the write path that produced the null row before proceeding.

---

## 3. Migration SQL

Execute as a single transaction. If any `ALTER TABLE` fails, the transaction rolls back automatically.

```sql
BEGIN;

ALTER TABLE ai_insights             ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE audit_events            ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE catalysts               ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE debt_funds              ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE decisions               ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE entities                ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE fixed_income_holdings   ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE goals                   ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE insurance_policies      ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE manual_portfolios       ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE mf_performance_trackers ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE mf_portfolio_snapshots  ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE notes                   ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE peers                   ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE portfolios              ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE private_equity_funds    ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE private_investments     ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE rebalance_targets       ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE researched_equities     ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE simulation_portfolios   ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE themes                  ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE triggers                ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE watchlist               ALTER COLUMN tenant_id SET NOT NULL;

COMMIT;
```

> **Do not execute this SQL.** This block is documentation only.

**Important:** Run the pre-migration verification SQL (§2) immediately before executing this block. The migration should complete in milliseconds — `SET NOT NULL` on an already-clean column requires only a table lock and metadata write, not a full table scan.

---

## 4. Rollback SQL

If anything fails after migration, run this block to restore nullable status instantly.

```sql
BEGIN;

ALTER TABLE ai_insights             ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE audit_events            ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE catalysts               ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE debt_funds              ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE decisions               ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE entities                ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE fixed_income_holdings   ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE goals                   ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE insurance_policies      ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE manual_portfolios       ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE mf_performance_trackers ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE mf_portfolio_snapshots  ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE notes                   ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE peers                   ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE portfolios              ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE private_equity_funds    ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE private_investments     ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE rebalance_targets       ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE researched_equities     ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE simulation_portfolios   ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE themes                  ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE triggers                ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE watchlist               ALTER COLUMN tenant_id DROP NOT NULL;

COMMIT;
```

> **Do not execute this SQL unless the migration has been applied and a rollback is required.**

**Note on `assertRecordBelongsToTenant` passthrough:** After rollback, the null-tenantId passthrough in `assertRecordBelongsToTenant` remains in place and any legacy null-tenantId rows would again be accessible. This is the intended safety net.

---

## 5. Drizzle Schema Changes Required

After the migration SQL is applied, `drizzle-kit push` must be run to sync the schema. The following changes must be made to `shared/schema.ts` before or alongside the migration to keep Drizzle's model in sync with the database.

**Pattern:** For each of the 23 tables, change:
```typescript
// Before (nullable)
tenantId: varchar("tenant_id").references(() => tenants.id),

// After (NOT NULL)
tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
```

### Exact changes per table

| Table | Variable in schema.ts | Current line | Change |
|---|---|---|---|
| `entities` | `entities` | `tenantId: varchar("tenant_id").references(() => tenants.id),` | add `.notNull()` |
| `portfolios` | `portfolios` | same pattern | add `.notNull()` |
| `notes` | `notes` | same pattern | add `.notNull()` |
| `peers` | `peers` | same pattern | add `.notNull()` |
| `catalysts` | `catalysts` | same pattern | add `.notNull()` |
| `triggers` | `triggers` | same pattern | add `.notNull()` |
| `decisions` | `decisions` | same pattern | add `.notNull()` |
| `watchlist` | `watchlist` | same pattern | add `.notNull()` |
| `themes` | `themes` | same pattern | add `.notNull()` |
| `private_investments` | `privateInvestments` | same pattern | add `.notNull()` |
| `private_equity_funds` | `privateEquityFunds` | same pattern | add `.notNull()` |
| `simulation_portfolios` | `simulationPortfolios` | same pattern | add `.notNull()` |
| `mf_portfolio_snapshots` | `mfPortfolioSnapshots` | same pattern | add `.notNull()` |
| `mf_performance_trackers` | `mfPerformanceTrackers` | same pattern | add `.notNull()` |
| `goals` | `goals` | same pattern | add `.notNull()` |
| `rebalance_targets` | `rebalanceTargets` | same pattern | add `.notNull()` |
| `audit_events` | `auditEvents` | same pattern | add `.notNull()` |
| `ai_insights` | `aiInsights` | same pattern | add `.notNull()` |
| `debt_funds` | `debtFunds` | same pattern | add `.notNull()` |
| `insurance_policies` | `insurancePolicies` | same pattern | add `.notNull()` |
| `fixed_income_holdings` | `fixedIncomeHoldings` | same pattern | add `.notNull()` |
| `researched_equities` | `researchedEquities` | same pattern | add `.notNull()` |
| `manual_portfolios` | `manualPortfolios` | same pattern | add `.notNull()` |

**Unchanged (already NOT NULL in schema):**
- `tenant_members`, `tenant_invitations`, `tenant_settings` — already `.notNull().references()`

**Unchanged (remain nullable):**
- `mutual_fund_data` — stays `varchar("tenant_id").references(() => tenants.id)` (no `.notNull()`)
- `audit_logs` — stays `varchar("tenant_id").references(() => tenants.id, { onDelete: "set null" })` (no `.notNull()`)

### Deployment sequence

1. Apply migration SQL (§3) to database
2. Update `shared/schema.ts` (23 `.notNull()` additions)
3. Run `npm run db:push` — drizzle-kit will detect the column is already NOT NULL and confirm no schema drift
4. Restart the application — confirm clean startup

> `assertRecordBelongsToTenant` null-tenantId passthrough may now be removed (optional) since no rows with null `tenant_id` can exist on these tables. Leave in place until RLS is enabled.

---

## 6. Risk Review

### What could break after NOT NULL is enforced

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| A create route missed in the audit still writes null `tenant_id` | Very low — 3 full audit passes done | Migration immediately rejects the insert with `NOT NULL violation` | Roll back (§4), find the route, fix it, re-migrate |
| Background job upsert writes to a newly-NOT NULL table without tenant context | Low — bulk-metrics is read-only for all covered tables | Same as above — immediate failure | Roll back |
| `drizzle-kit push` attempts to revert NOT NULL after schema update | None — drizzle detects existing NOT NULL and no-ops | None | Review drizzle output before committing |
| Null tenantId passthrough in `assertRecordBelongsToTenant` behaves differently | None — passthrough stays for records that bypass the new constraint | None | Leave passthrough in place |

### Routes recently hardened (Phases 6B-5 and 6B-6)

The following routes were the source of null tenant_id risk and were fixed before this migration:

| Phase | Routes Fixed |
|---|---|
| 6B-5 | `POST /api/snapshots/confirm`, `POST /api/snapshots/confirm-wealth-register`, `POST /api/mutual-funds/bulk-confirm`, `POST /api/cas/import` |
| 6B-5 | `PUT /api/goals/:id`, `DELETE /api/goals/:id`, `PUT /api/rebalance-targets/:id`, `DELETE /api/rebalance-targets/:id` |
| 6B-6 | `POST /api/companies/:id/catalysts`, `POST /api/companies/:id/triggers`, `POST /api/companies/:id/peers`, `POST /api/audit-events` |

### What to test immediately after migration

1. **Portfolio creation** — create a portfolio via UI; confirm row is inserted without error
2. **CAS import** — upload a CAS PDF; confirm portfolios, debt funds, fixed income, and insurance rows are created
3. **MF bulk-confirm** — confirm a mutual fund import; confirm portfolio row created
4. **Entity creation** — add a new entity; confirm no error
5. **Watchlist add** — add a company to watchlist; confirm row created
6. **Goals create/update/delete** — full CRUD cycle
7. **Catalyst create** — add a catalyst to a company; confirm row created
8. **Trigger create** — add a trigger to a company; confirm row created
9. **Peer add** — add a peer to a company; confirm row created
10. **Audit events** — perform an action that logs an audit event; confirm row created
11. **`POST /api/mf/research-add`** — confirm this route still works (writes to `mutual_fund_data` which remains nullable — should be unaffected)
12. **DB check** — re-run pre-check query from §2; confirm all null_counts remain 0

### Why RLS is still separate and should not be enabled in this phase

NOT NULL enforcement and Row-Level Security are independent database features:

| Feature | What it enforces |
|---|---|
| `NOT NULL` on `tenant_id` | Every row has a tenant owner — data integrity guarantee |
| PostgreSQL RLS | Every query automatically filters by the calling session's tenant — query isolation guarantee |

NOT NULL is a structural prerequisite for RLS (you cannot write a meaningful RLS policy against a nullable column), but enabling RLS requires additional infrastructure that does not exist yet:

1. A session variable mechanism (`SET app.active_tenant_id = '...'`) to communicate the active tenant to PostgreSQL at the connection level
2. Background job context (bulk-metrics, seed jobs, drizzle-kit) must either bypass RLS or set the variable correctly
3. 23+ RLS policies must be written and tested
4. `mutual_fund_data` hybrid architecture must be resolved (global rows would be blocked by a tenant-scoped RLS policy)

Enabling RLS before all of the above is in place would break bulk-metrics, seeding, drizzle-kit push, and any query that does not set the session variable — causing silent query failures that return empty data rather than errors.

---

## 7. Recommendation

**Proceed with the migration.** All pre-conditions are met:

- ✅ 26/28 tables have been audit-verified as clean (3 already NOT NULL, 23 ready to migrate)
- ✅ All write paths for the 23 eligible tables stamp `tenantId` server-side
- ✅ Zero null rows exist in any of the 23 tables
- ✅ Default Workspace is present; Ashok is confirmed as owner
- ✅ Rollback is instantaneous (`DROP NOT NULL` completes in milliseconds)
- ✅ `assertRecordBelongsToTenant` null passthrough provides a safe fallback after migration

**Suggested execution order:**
1. Run pre-check SQL (§2) immediately before
2. Execute migration SQL (§3) in a single transaction
3. Update 23 lines in `shared/schema.ts` (§5)
4. Run `npm run db:push` and confirm no drift
5. Restart app and run the test checklist (§6)
6. If any test fails, execute rollback SQL (§4) immediately

**Do not** enable RLS, remove `assertRecordBelongsToTenant` null passthrough, or migrate `mutual_fund_data` or `audit_logs` in this step.

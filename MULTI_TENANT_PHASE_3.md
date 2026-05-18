# Multi-Tenant Migration — Phase 3: Nullable tenant_id Columns + Backfill

## What this phase does

- Adds a **nullable `tenant_id` column** to all 24 tenant-owned business tables
- Adds a **foreign key** to `tenants(id)` on each column
- Adds **per-table indexes** on `tenant_id` and composite indexes on `(tenant_id, user_id)` or `(tenant_id, company_id)` where applicable
- **Backfills all existing rows** to point to the Default Workspace (`slug: 'default-workspace'`)

This is a **pure schema extension + data backfill**. No existing column, row, or value was altered. No business logic was changed. No routes or UI were touched.

---

## What this phase does NOT do

- Does NOT make `tenant_id` NOT NULL (nullable in this phase — enforced in Phase 5)
- Does NOT enable Row-Level Security
- Does NOT refactor API routes to filter by `tenant_id`
- Does NOT change the UI
- Does NOT delete or modify any existing business data
- Does NOT add `tenant_id` to global reference tables (`companies`, `pms_industry_schemes`, `pe_industry_funds`, `mf_manager_history`, `system_cache`, `app_settings`) or child tables

---

## Tables modified (24 total)

| # | Table | FK Index | Composite Index |
|---|---|---|---|
| 1 | `entities` | `idx_entities_tenant_id` | `idx_entities_tenant_user` (tenant_id, user_id) |
| 2 | `portfolios` | `idx_portfolios_tenant_id` | `idx_portfolios_tenant_user` (tenant_id, user_id) |
| 3 | `notes` | `idx_notes_tenant_id` | `idx_notes_tenant_company` (tenant_id, company_id) |
| 4 | `peers` | `idx_peers_tenant_id` | `idx_peers_tenant_company` (tenant_id, company_id) |
| 5 | `catalysts` | `idx_catalysts_tenant_id` | `idx_catalysts_tenant_company` (tenant_id, company_id) |
| 6 | `triggers` | `idx_triggers_tenant_id` | `idx_triggers_tenant_company` (tenant_id, company_id) |
| 7 | `decisions` | `idx_decisions_tenant_id` | `idx_decisions_tenant_user` (tenant_id, user_id) |
| 8 | `watchlist` | `idx_watchlist_tenant_id` | `idx_watchlist_tenant_user` (tenant_id, user_id) |
| 9 | `themes` | `idx_themes_tenant_id` | `idx_themes_tenant_user` (tenant_id, user_id) |
| 10 | `mutual_fund_data` | `idx_mutual_fund_data_tenant_id` | `idx_mutual_fund_data_tenant_company` (tenant_id, company_id) |
| 11 | `private_investments` | `idx_private_investments_tenant_id` | `idx_private_investments_tenant_user` (tenant_id, user_id) |
| 12 | `private_equity_funds` | `idx_private_equity_funds_tenant_id` | `idx_private_equity_funds_tenant_user` (tenant_id, user_id) |
| 13 | `simulation_portfolios` | `idx_simulation_portfolios_tenant_id` | `idx_simulation_portfolios_tenant_user` (tenant_id, user_id) |
| 14 | `mf_portfolio_snapshots` | `idx_mf_portfolio_snapshots_tenant_id` | `idx_mf_portfolio_snapshots_tenant_user` (tenant_id, user_id) |
| 15 | `mf_performance_trackers` | `idx_mf_performance_trackers_tenant_id` | `idx_mf_performance_trackers_tenant_user` (tenant_id, user_id) |
| 16 | `goals` | `idx_goals_tenant_id` | `idx_goals_tenant_user` (tenant_id, user_id) |
| 17 | `rebalance_targets` | `idx_rebalance_targets_tenant_id` | `idx_rebalance_targets_tenant_user` (tenant_id, user_id) |
| 18 | `audit_events` | `idx_audit_events_tenant_id` | `idx_audit_events_tenant_user` (tenant_id, user_id) |
| 19 | `ai_insights` | `idx_ai_insights_tenant_id` | `idx_ai_insights_tenant_user` (tenant_id, user_id) |
| 20 | `debt_funds` | `idx_debt_funds_tenant_id` | `idx_debt_funds_tenant_user` (tenant_id, user_id) |
| 21 | `insurance_policies` | `idx_insurance_policies_tenant_id` | `idx_insurance_policies_tenant_user` (tenant_id, user_id) |
| 22 | `fixed_income_holdings` | `idx_fixed_income_holdings_tenant_id` | `idx_fixed_income_holdings_tenant_user` (tenant_id, user_id) |
| 23 | `researched_equities` | `idx_researched_equities_tenant_id` | `idx_researched_equities_tenant_user` (tenant_id, user_id) |
| 24 | `manual_portfolios` | `idx_manual_portfolios_tenant_id` | `idx_manual_portfolios_tenant_user` (tenant_id, user_id) |

## Tables intentionally left unchanged

**Global reference tables** (shared market data, no tenant isolation needed):
`companies`, `pms_industry_schemes`, `pe_industry_funds`, `mf_manager_history`, `system_cache`, `app_settings`

**Child tables** (tenant inherited via parent FK, no direct column needed):
`entity_aliases`, `snapshots`, `equity_holdings`, `theme_companies`, `theme_sources`,
`mf_snapshot_funds`, `mf_performance_checkpoints`, `pms_cash_flows`, `pms_churn`,
`simulation_holdings`, `manual_transactions`

**Infrastructure tables**: `session`, `users`, `groups`, `group_members`

**Note on `mutual_fund_data`**: This is a hybrid table — it contains both market reference data and user-specific annotation fields. `tenant_id` has been added as nullable for future isolation. A full hybrid split (separating market data from user-specific rows) is deferred to Phase 4+.

---

## Row counts before and after backfill

| Table | Pre-migration | Post-migration | Delta |
|---|---|---|---|
| portfolios | 3 | 3 | 0 |
| peers | 15 | 15 | 0 |
| mutual_fund_data | 15 | 15 | 0 |
| debt_funds | 6 | 6 | 0 |
| insurance_policies | 1 | 1 | 0 |
| fixed_income_holdings | 1 | 1 | 0 |
| All other 18 tables | 0 | 0 | 0 |

**No rows were added, deleted, or duplicated.**

---

## Backfill SQL

Run to re-apply (idempotent — uses `WHERE tenant_id IS NULL`):

```sql
DO $$
DECLARE
  tid VARCHAR := (SELECT id FROM tenants WHERE slug = 'default-workspace');
BEGIN
  UPDATE entities               SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE portfolios              SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE notes                   SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE peers                   SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE catalysts               SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE triggers                SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE decisions               SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE watchlist               SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE themes                  SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE mutual_fund_data        SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE private_investments     SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE private_equity_funds    SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE simulation_portfolios   SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE mf_portfolio_snapshots  SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE mf_performance_trackers SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE goals                   SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE rebalance_targets       SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE audit_events            SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE ai_insights             SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE debt_funds              SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE insurance_policies      SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE fixed_income_holdings   SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE researched_equities     SET tenant_id = tid WHERE tenant_id IS NULL;
  UPDATE manual_portfolios       SET tenant_id = tid WHERE tenant_id IS NULL;
END $$;
```

---

## Verification SQL

```sql
-- 1. All 24 tables have tenant_id column
SELECT table_name FROM information_schema.columns
WHERE table_schema = 'public'
  AND column_name = 'tenant_id'
  AND table_name IN (
    'entities','portfolios','notes','peers','catalysts','triggers',
    'decisions','watchlist','themes','mutual_fund_data',
    'private_investments','private_equity_funds','simulation_portfolios',
    'mf_portfolio_snapshots','mf_performance_trackers','goals',
    'rebalance_targets','audit_events','ai_insights','debt_funds',
    'insurance_policies','fixed_income_holdings','researched_equities',
    'manual_portfolios'
  )
ORDER BY table_name;
-- expect: 24 rows

-- 2. No NULL tenant_id remains on tables with existing rows
SELECT 'portfolios'       AS tbl, COUNT(*) FROM portfolios       WHERE tenant_id IS NULL
UNION ALL SELECT 'peers',           COUNT(*) FROM peers           WHERE tenant_id IS NULL
UNION ALL SELECT 'mutual_fund_data',COUNT(*) FROM mutual_fund_data WHERE tenant_id IS NULL
UNION ALL SELECT 'debt_funds',      COUNT(*) FROM debt_funds      WHERE tenant_id IS NULL
UNION ALL SELECT 'insurance_policies',COUNT(*) FROM insurance_policies WHERE tenant_id IS NULL
UNION ALL SELECT 'fixed_income_holdings',COUNT(*) FROM fixed_income_holdings WHERE tenant_id IS NULL;
-- expect: all 0

-- 3. Row counts unchanged
SELECT 'portfolios' AS tbl, COUNT(*) FROM portfolios
UNION ALL SELECT 'peers',           COUNT(*) FROM peers
UNION ALL SELECT 'mutual_fund_data',COUNT(*) FROM mutual_fund_data
UNION ALL SELECT 'debt_funds',      COUNT(*) FROM debt_funds;
-- expect: 3, 15, 15, 6

-- 4. Global tables still have NO tenant_id column
SELECT table_name FROM information_schema.columns
WHERE table_schema = 'public'
  AND column_name = 'tenant_id'
  AND table_name IN ('companies','pms_industry_schemes','pe_industry_funds','system_cache');
-- expect: 0 rows

-- 5. Indexes created
SELECT indexname FROM pg_indexes WHERE schemaname='public' AND indexname LIKE 'idx_%tenant%'
ORDER BY indexname;
-- expect: 48 indexes (24 single + 24 composite)

-- 6. tenant_id is nullable (should return 'YES')
SELECT column_name, is_nullable FROM information_schema.columns
WHERE table_schema='public' AND table_name='portfolios' AND column_name='tenant_id';
-- expect: tenant_id | YES
```

---

## Rollback SQL

To remove all Phase 3 changes (drops columns and their indexes):

```sql
ALTER TABLE entities               DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE portfolios             DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE notes                  DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE peers                  DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE catalysts              DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE triggers               DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE decisions              DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE watchlist              DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE themes                 DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE mutual_fund_data       DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE private_investments    DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE private_equity_funds   DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE simulation_portfolios  DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE mf_portfolio_snapshots DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE mf_performance_trackers DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE goals                  DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE rebalance_targets      DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE audit_events           DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE ai_insights            DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE debt_funds             DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE insurance_policies     DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE fixed_income_holdings  DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE researched_equities    DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE manual_portfolios      DROP COLUMN IF EXISTS tenant_id;
```

> Dropping a column in PostgreSQL automatically drops its dependent indexes.
> No data loss on existing business rows — only `tenant_id` values are removed.

---

## Risks and assumptions

| # | Risk / Assumption | Mitigation |
|---|---|---|
| 1 | App code may pass `tenantId: undefined` on INSERT for new rows going forward | `tenant_id` is nullable — no constraint violation. New rows will have NULL until routes are updated in Phase 5. |
| 2 | `mutual_fund_data` is partially shared market data | Backfilled to Default Workspace for now. Full hybrid split (market rows vs. user-specific rows) deferred to Phase 4+. |
| 3 | TypeScript types for all 24 tables now include `tenantId: string \| null` | No type errors — column is nullable so the field is optional in insert schemas. |
| 4 | `drizzle-kit push` was used (not `migrate`) | Safe for development — applies diffs directly. Production should use `drizzle-kit generate` + migration files. |

## Confirmation: RLS not enabled

Row-Level Security was **not** enabled on any table in this phase.
All existing queries continue to work without modification.

-- STEP 2 / §5 — tenant_id backfill for the 13 populated tables
-- Run as a single transaction against PRODUCTION.
-- Run ONLY after 01_default_workspace.sql has succeeded.
-- Idempotent: each UPDATE is bounded by WHERE tenant_id IS NULL.
-- Expected total rows updated: 254.

BEGIN;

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

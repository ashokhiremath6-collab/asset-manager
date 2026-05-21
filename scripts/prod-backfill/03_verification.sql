-- STEP 2 / §6 — Verification queries
-- Read-only. Run against PRODUCTION after 01 and 02 complete.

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

-- 6.8 Row counts unchanged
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
-- expect: 14, 16, 162, 7, 11, 2, 2, 2, 3, 32, 1, 1, 1 (total: 254)

-- 6.9 SIF global tables exist (and are still empty)
SELECT 'sif_master' AS t, COUNT(*) FROM sif_master
UNION ALL SELECT 'sif_nav_history', COUNT(*) FROM sif_nav_history
UNION ALL SELECT 'sif_holdings_disclosure', COUNT(*) FROM sif_holdings_disclosure
UNION ALL SELECT 'sif_disclosure_event', COUNT(*) FROM sif_disclosure_event
UNION ALL SELECT 'sif_manager_history', COUNT(*) FROM sif_manager_history
ORDER BY 1;
-- expect: every row's count = 0

-- 6.10 No NEW RLS policies were created by this backfill
SELECT schemaname, tablename, COUNT(*) AS policies
FROM pg_policies WHERE schemaname='public'
GROUP BY 1,2 ORDER BY 1,2;
-- expect: 7 tables × 4 policies = 28 total
-- (catalysts, decisions, goals, notes, rebalance_targets, triggers, watchlist)

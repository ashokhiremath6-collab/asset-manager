-- STEP 2 / §4 — Default Workspace backfill
-- Run as a single transaction against PRODUCTION.
-- Idempotent: re-running is a no-op.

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

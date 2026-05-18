# Multi-Tenant Migration Plan — Equity Decision Desk
**Status:** Planning only. No code or database changes in this document.**Date:** May 2026

---

## Infrastructure Note on RLS

The prompt references "Supabase/Postgres Row Level Security." This app uses **self-managed PostgreSQL** (Replit's built-in database), not Supabase. Standard PostgreSQL RLS is identical at the SQL level and is used throughout this plan. No Supabase-specific functions (`auth.uid()`, Supabase dashboard, etc.) are assumed. If a future Supabase migration is desired, the RLS policies in this plan transfer with only minor syntax changes.

---

## 1. Current Database Structure

### 1.1 All Current Tables

| Table | Description |
|---|---|
| `session` | Express session store (connect-pg-simple) |
| `users` | User accounts (username + hashed password) |
| `groups` | Current ad-hoc sharing groups |
| `group_members` | Membership in groups |
| `entities` | Canonical portfolio owners (e.g., family members, trusts) |
| `entity_aliases` | Name aliases for canonical entities |
| `portfolios` | Portfolio accounts (equity, MF, PMS, PE, etc.) |
| `snapshots` | Point-in-time portfolio snapshots |
| `equity_holdings` | Individual holdings within a snapshot |
| `companies` | Company/fund registry (name, ticker, sector) |
| `notes` | Investment thesis and case notes per company |
| `peers` | Peer comparison list per company |
| `catalysts` | Expected catalysts per company |
| `triggers` | Review trigger conditions per company |
| `decisions` | Investment decision log |
| `watchlist` | Watch list items |
| `themes` | Investment themes / opportunity tracking |
| `theme_companies` | Companies within a theme |
| `theme_sources` | Source articles for a theme |
| `mutual_fund_data` | MF market data + some user-specific fields |
| `mf_manager_history` | Historical fund manager records |
| `private_investments` | Unlisted/private company investments |
| `private_equity_funds` | LP fund commitment records |
| `simulation_portfolios` | Virtual/sandbox portfolios |
| `simulation_holdings` | Holdings within a simulation portfolio |
| `mf_portfolio_snapshots` | MF portfolio health snapshots |
| `mf_snapshot_funds` | Fund-level data within an MF snapshot |
| `mf_performance_trackers` | Baseline-vs-current MF performance trackers |
| `mf_performance_checkpoints` | Checkpoints within a performance tracker |
| `pms_cash_flows` | PMS portfolio cash flows for real-IRR |
| `pms_industry_schemes` | Industry-level PMS benchmark table |
| `pe_industry_funds` | Industry-level PE/AIF benchmark table |
| `goals` | Financial goals |
| `rebalance_targets` | Rebalancing allocation targets |
| `audit_events` | Current lightweight audit log |
| `pms_churn` | PMS quarterly realised gains/turnover |
| `ai_insights` | AI-generated portfolio insights |
| `debt_funds` | Debt fund holdings |
| `insurance_policies` | Life/health/ULIP policy tracker |
| `fixed_income_holdings` | Bonds, G-Secs, SGBs, NCDs |
| `researched_equities` | Equity research tracking per user |
| `app_settings` | System key-value settings store |
| `manual_portfolios` | Transaction-based manual portfolios |
| `manual_transactions` | Transactions within manual portfolios |
| `system_cache` | Server-side cache (Yahoo Finance, etc.) |

### 1.2 Global / Shared Reference Tables (No tenant_id needed)

These contain public market data shared across all tenants. They must never contain tenant-specific annotations.

| Table | Reason |
|---|---|
| `session` | Infrastructure — session management |
| `companies` | Global market registry (see §4 for hybrid strategy) |
| `pms_industry_schemes` | Public PMS benchmark league table |
| `pe_industry_funds` | Public PE/AIF benchmark data |
| `mf_manager_history` | Public fund manager history per company |
| `app_settings` | System-level configuration |
| `system_cache` | Server-side HTTP cache |

### 1.3 Tenant-Owned Tables (Require tenant_id)

These hold business data that must be fully isolated per tenant.

| Table | Current Owner Field | Notes |
|---|---|---|
| `entities` | `user_id` | Canonical account owners |
| `portfolios` | `user_id` | Core asset container |
| `notes` | `user_id` | Investment thesis |
| `catalysts` | `user_id` | Catalyst tracking |
| `triggers` | `user_id` | Review conditions |
| `decisions` | `user_id` | Decision journal |
| `watchlist` | `user_id` | Watch list |
| `themes` | `user_id` | Opportunity themes |
| `private_investments` | `user_id` | Unlisted investments |
| `private_equity_funds` | `user_id` | PE fund commitments |
| `simulation_portfolios` | `user_id` | Virtual portfolios |
| `mf_portfolio_snapshots` | `user_id` | MF health snapshots |
| `mf_performance_trackers` | `user_id` | MF performance trackers |
| `goals` | `user_id` | Financial goals |
| `rebalance_targets` | `user_id` | Allocation targets |
| `audit_events` | `user_id` | Audit log |
| `ai_insights` | `user_id` | AI analysis results |
| `debt_funds` | `user_id` | Debt fund holdings |
| `insurance_policies` | `user_id` | Insurance policies |
| `fixed_income_holdings` | `user_id` | Fixed income |
| `researched_equities` | `user_id` | Research tracking |
| `manual_portfolios` | `user_id` | Manual portfolios |
| `peers` | none (via company_id) | Move to tenant-owned (see §4) |
| `mutual_fund_data` | none (partially user-specific) | Hybrid split required (see §4) |

### 1.4 Child Tables (Inherit tenant via parent FK)

These do not need their own `tenant_id` column because their ownership is derived from the parent.

| Child Table | Parent Table | Via Column |
|---|---|---|
| `entity_aliases` | `entities` | `entity_id` |
| `snapshots` | `portfolios` | `portfolio_id` |
| `equity_holdings` | `snapshots` | `snapshot_id` |
| `theme_companies` | `themes` | `theme_id` |
| `theme_sources` | `themes` | `theme_id` |
| `mf_snapshot_funds` | `mf_portfolio_snapshots` | `snapshot_id` |
| `mf_performance_checkpoints` | `mf_performance_trackers` | `tracker_id` |
| `pms_cash_flows` | `portfolios` | `portfolio_id` |
| `pms_churn` | `portfolios` | `portfolio_id` |
| `simulation_holdings` | `simulation_portfolios` | `simulation_portfolio_id` |
| `manual_transactions` | `manual_portfolios` | `portfolio_id` |

---

## 2. Proposed New Tables

### 2.1 `tenants`

```sql
CREATE TABLE tenants (
  id            VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  slug          TEXT NOT NULL UNIQUE,           -- URL-safe identifier e.g. "family-office-sharma"
  plan          TEXT NOT NULL DEFAULT 'free',   -- 'free' | 'pro' | 'enterprise'
  status        TEXT NOT NULL DEFAULT 'active', -- 'active' | 'suspended' | 'deleted'
  settings_json JSONB,                          -- tenant-level preferences
  created_at    TIMESTAMP NOT NULL DEFAULT now(),
  updated_at    TIMESTAMP NOT NULL DEFAULT now()
);

CREATE INDEX idx_tenants_slug ON tenants(slug);
CREATE INDEX idx_tenants_status ON tenants(status);
```

### 2.2 `tenant_members`

Replaces the current `groups` / `group_members` tables.

```sql
CREATE TABLE tenant_members (
  id          VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   VARCHAR NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id     VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        TEXT NOT NULL DEFAULT 'viewer',  -- 'owner' | 'admin' | 'analyst' | 'viewer'
  status      TEXT NOT NULL DEFAULT 'active',  -- 'active' | 'invited' | 'suspended' | 'removed'
  invited_by  VARCHAR REFERENCES users(id),
  joined_at   TIMESTAMP,
  created_at  TIMESTAMP NOT NULL DEFAULT now(),
  updated_at  TIMESTAMP NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id)
);

CREATE INDEX idx_tenant_members_tenant  ON tenant_members(tenant_id);
CREATE INDEX idx_tenant_members_user    ON tenant_members(user_id);
CREATE INDEX idx_tenant_members_status  ON tenant_members(tenant_id, status);
```

**Role capabilities:**

| Capability | Owner | Admin | Analyst | Viewer |
|---|:---:|:---:|:---:|:---:|
| Read all tenant data | ✓ | ✓ | ✓ | ✓ |
| Create/edit portfolios, holdings, notes, watchlist | ✓ | ✓ | ✓ | ✗ |
| Create/edit valuation models, themes, decisions | ✓ | ✓ | ✓ | ✗ |
| Delete any tenant record | ✓ | ✓ | ✗ | ✗ |
| Invite / remove Viewer and Analyst | ✓ | ✓ | ✗ | ✗ |
| Invite / remove Admin | ✓ | ✗ | ✗ | ✗ |
| Remove Owner | ✗ | ✗ | ✗ | ✗ |
| Manage tenant settings | ✓ | ✗ | ✗ | ✗ |
| Delete tenant | ✓ | ✗ | ✗ | ✗ |
| Manage billing | ✓ | ✗ | ✗ | ✗ |

### 2.3 `profiles`

Extends `users` with display and preference data without altering the auth table.

```sql
CREATE TABLE profiles (
  user_id      VARCHAR PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name TEXT,
  email        TEXT,
  avatar_url   TEXT,
  timezone     TEXT DEFAULT 'Asia/Kolkata',
  locale       TEXT DEFAULT 'en-IN',
  preferences  JSONB,                           -- UI preferences (theme, default currency, etc.)
  created_at   TIMESTAMP NOT NULL DEFAULT now(),
  updated_at   TIMESTAMP NOT NULL DEFAULT now()
);
```

### 2.4 `tenant_invitations`

```sql
CREATE TABLE tenant_invitations (
  id           VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    VARCHAR NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invited_by   VARCHAR NOT NULL REFERENCES users(id),
  email        TEXT NOT NULL,
  role         TEXT NOT NULL DEFAULT 'viewer',
  token        VARCHAR NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(32), 'hex'),
  status       TEXT NOT NULL DEFAULT 'pending',  -- 'pending' | 'accepted' | 'expired' | 'revoked'
  expires_at   TIMESTAMP NOT NULL DEFAULT (now() + INTERVAL '7 days'),
  accepted_at  TIMESTAMP,
  created_at   TIMESTAMP NOT NULL DEFAULT now()
);

CREATE INDEX idx_invitations_token     ON tenant_invitations(token);
CREATE INDEX idx_invitations_tenant    ON tenant_invitations(tenant_id);
CREATE INDEX idx_invitations_email     ON tenant_invitations(email);
```

### 2.5 `tenant_settings`

```sql
CREATE TABLE tenant_settings (
  tenant_id    VARCHAR PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  default_currency  TEXT DEFAULT 'INR',
  date_format       TEXT DEFAULT 'DD/MM/YYYY',
  fiscal_year_start TEXT DEFAULT '04-01',        -- MM-DD
  allowed_ip_ranges JSONB,                       -- optional IP allowlist
  mfa_required      BOOLEAN DEFAULT false,
  settings_json     JSONB,
  updated_at   TIMESTAMP NOT NULL DEFAULT now()
);
```

### 2.6 `audit_logs` (replaces `audit_events`)

The existing `audit_events` table is lightweight. The new table is richer.

```sql
CREATE TABLE audit_logs (
  id            VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     VARCHAR REFERENCES tenants(id) ON DELETE SET NULL,
  actor_user_id VARCHAR REFERENCES users(id) ON DELETE SET NULL,
  action        TEXT NOT NULL,          -- e.g. 'portfolio.create', 'user.invite', 'login.success'
  entity_type   TEXT,                  -- e.g. 'portfolio', 'snapshot', 'user'
  entity_id     TEXT,
  old_values    JSONB,
  new_values    JSONB,
  ip_address    TEXT,
  user_agent    TEXT,
  metadata      JSONB,                 -- additional context
  created_at    TIMESTAMP NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_logs_tenant     ON audit_logs(tenant_id, created_at DESC);
CREATE INDEX idx_audit_logs_actor      ON audit_logs(actor_user_id, created_at DESC);
CREATE INDEX idx_audit_logs_entity     ON audit_logs(entity_type, entity_id);
CREATE INDEX idx_audit_logs_action     ON audit_logs(action);
```

---

## 3. Existing Table Migration

### Summary Table

| Table | Add `tenant_id` | Add `created_by` | Add `updated_by` | Add `created_at` | Add `updated_at` | Backfill Strategy |
|---|:---:|:---:|:---:|:---:|:---:|---|
| `entities` | ✓ | — | — | — (exists implicitly) | — | Assign to default tenant for existing user_id |
| `portfolios` | ✓ | — | — | ✓ (exists) | — | Assign to default tenant for existing user_id |
| `notes` | ✓ | — | — | — | ✓ (exists) | Assign to default tenant for existing user_id |
| `catalysts` | ✓ | — | — | — | — | Assign to default tenant for existing user_id |
| `triggers` | ✓ | — | — | — | — | Assign to default tenant for existing user_id |
| `decisions` | ✓ | — | — | ✓ (exists) | — | Assign to default tenant for existing user_id |
| `watchlist` | ✓ | — | — | ✓ (exists) | — | Assign to default tenant for existing user_id |
| `themes` | ✓ | — | — | ✓ (exists) | ✓ (exists) | Assign to default tenant for existing user_id |
| `private_investments` | ✓ | — | — | ✓ (exists) | ✓ (exists) | Assign to default tenant for existing user_id |
| `private_equity_funds` | ✓ | — | — | ✓ (exists) | ✓ (exists) | Assign to default tenant for existing user_id |
| `simulation_portfolios` | ✓ | — | — | ✓ (exists) | ✓ (exists) | Assign to default tenant for existing user_id |
| `mf_portfolio_snapshots` | ✓ | — | — | ✓ (exists) | — | Assign to default tenant for existing user_id |
| `mf_performance_trackers` | ✓ | — | — | ✓ (exists) | — | Assign to default tenant for existing user_id |
| `goals` | ✓ | — | — | ✓ (exists) | ✓ (exists) | Assign to default tenant for existing user_id |
| `rebalance_targets` | ✓ | — | — | ✓ (exists) | — | Assign to default tenant for existing user_id |
| `ai_insights` | ✓ | — | — | ✓ (exists) | — | Assign to default tenant for existing user_id |
| `debt_funds` | ✓ | — | — | ✓ (exists) | ✓ (exists) | Assign to default tenant for existing user_id |
| `insurance_policies` | ✓ | — | — | ✓ (exists) | ✓ (exists) | Assign to default tenant for existing user_id |
| `fixed_income_holdings` | ✓ | — | — | ✓ (exists) | ✓ (exists) | Assign to default tenant for existing user_id |
| `researched_equities` | ✓ | — | — | ✓ (exists) | — | Assign to default tenant for existing user_id |
| `manual_portfolios` | ✓ | — | — | ✓ (exists) | ✓ (exists) | Assign to default tenant for existing user_id |
| `peers` | ✓ | — | — | — | — | Assign to first-user tenant that added the peer (or global peer becomes tenant copy) |
| `audit_events` | Migrate to `audit_logs` | — | — | ✓ (exists) | — | Copy rows, assign tenant_id from user_id lookup |

### 3.1 Backfill Logic (applies to all tenant-owned tables)

During Phase 2–3, one "default tenant" will be created per existing user. The backfill SQL pattern is:

```sql
-- Step 1: Create one tenant per existing user (Phase 2)
INSERT INTO tenants (id, name, slug)
SELECT
  gen_random_uuid(),
  u.username || '''s Workspace',
  lower(regexp_replace(u.username, '[^a-z0-9]', '-', 'g'))
FROM users u;

-- Step 2: Create owner membership for each user
INSERT INTO tenant_members (tenant_id, user_id, role, status, joined_at)
SELECT t.id, u.id, 'owner', 'active', now()
FROM users u
JOIN tenants t ON t.slug = lower(regexp_replace(u.username, '[^a-z0-9]', '-', 'g'));

-- Step 3: Backfill tenant_id into each table (example for portfolios)
UPDATE portfolios p
SET tenant_id = tm.tenant_id
FROM tenant_members tm
WHERE tm.user_id = p.user_id
  AND tm.role = 'owner';
```

If a row has `user_id = NULL` (orphaned legacy data), assign it to the admin user's tenant.

### 3.2 Required Indexes per Table

For every tenant-owned table, add:
```sql
CREATE INDEX idx_{table}_tenant ON {table}(tenant_id);
-- Composite index for common query pattern:
CREATE INDEX idx_{table}_tenant_created ON {table}(tenant_id, created_at DESC);
```

### 3.3 NOT NULL Constraint Strategy

Do **not** add `NOT NULL` to `tenant_id` until after the backfill is verified (Phase 4). The migration sequence:
1. Add column as nullable: `ALTER TABLE x ADD COLUMN tenant_id VARCHAR REFERENCES tenants(id);`
2. Run backfill UPDATE
3. Verify zero NULLs: `SELECT COUNT(*) FROM x WHERE tenant_id IS NULL;`
4. Add constraint: `ALTER TABLE x ALTER COLUMN tenant_id SET NOT NULL;`

---

## 4. Company Registry Strategy

### The Problem

`companies` is a global registry seeded from holdings across all users. Currently, `notes`, `catalysts`, `triggers`, `peers`, `decisions`, `watchlist`, `researched_equities`, and `mutual_fund_data` all join to `companies.id`. Making `companies` tenant-specific would require each tenant to re-create the same global ticker records, causing massive duplication and breaking live data lookups (Yahoo Finance uses ticker).

### Recommendation: Option C — Hybrid Model

**Keep a global `companies` table as the public market data registry.** Tenant-specific annotations live in separate tenant-owned tables that reference the global record.

```
global_companies (renamed from companies)
  ├── id, name, ticker, exchange, market, currency, sector
  └── (read-only from tenant perspective — no tenant_id)

tenant_company_notes (was: notes)        → tenant_id + company_id
tenant_catalysts (was: catalysts)        → tenant_id + company_id
tenant_triggers (was: triggers)          → tenant_id + company_id
tenant_decisions (was: decisions)        → tenant_id + company_id
tenant_watchlist (was: watchlist)        → tenant_id + company_id
tenant_peers (was: peers, now scoped)    → tenant_id + company_id + peer_company_id
tenant_researched_equities               → tenant_id + company_id
```

**For `mutual_fund_data`:** Split into:
- `mutual_fund_market_data` (global): returns, risk metrics, AUM, expense ratio — updated from AMFI/mfapi/Groww
- `tenant_mf_annotations` (tenant-owned): `manual_purchase_date`, `prospect_notes`, `category_outlook` — tenant-specific overrides

**For `peers`:** Currently has no `user_id`, meaning peer lists are shared globally. Under multi-tenancy, peer lists become tenant-specific (each tenant curates their own comparators). Migrate by cloning existing peer rows into a `tenant_id`-scoped table for the tenant of the user who created the company record.

**Why Option C is safest:**
- Global tickers/names are unique and non-sensitive — sharing them is safe and efficient
- Prevents ticker duplication across tenants
- Live data lookups (Yahoo Finance, AMFI) work against one canonical ticker
- Tenant-specific notes, decisions, and watchlists are properly isolated
- No data is leaked because tenant-specific tables are RLS-protected

---

## 5. Row Level Security Plan

### 5.1 Prerequisites

Before enabling RLS, the server must connect using a **session-role** pattern:
- Use a **service account** (`app_service_role`) with `BYPASSRLS` for all server-initiated queries (migrations, startup seeding, background jobs)
- Use a **row-level account** (`app_rls_role`) without bypass for user-facing API calls — this account relies on a session variable to identify the current user/tenant

```sql
-- Set session context before each user query
SET LOCAL app.current_user_id = '<user_id>';
SET LOCAL app.current_tenant_id = '<tenant_id>';
```

The Express app sets these via a middleware wrapper around user-facing DB calls.

### 5.2 Helper Functions

```sql
CREATE OR REPLACE FUNCTION current_app_user_id() RETURNS VARCHAR AS $$
  SELECT current_setting('app.current_user_id', true)::VARCHAR;
$$ LANGUAGE SQL STABLE;

CREATE OR REPLACE FUNCTION current_app_tenant_id() RETURNS VARCHAR AS $$
  SELECT current_setting('app.current_tenant_id', true)::VARCHAR;
$$ LANGUAGE SQL STABLE;

CREATE OR REPLACE FUNCTION is_tenant_member(t_id VARCHAR, min_role TEXT DEFAULT 'viewer') RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM tenant_members
    WHERE tenant_id = t_id
      AND user_id = current_app_user_id()
      AND status = 'active'
      AND role IN (
        CASE min_role
          WHEN 'owner'   THEN ARRAY['owner']
          WHEN 'admin'   THEN ARRAY['owner','admin']
          WHEN 'analyst' THEN ARRAY['owner','admin','analyst']
          ELSE                ARRAY['owner','admin','analyst','viewer']
        END
      )
  );
$$ LANGUAGE SQL STABLE;
```

### 5.3 RLS Policies per Table

#### `portfolios` (pattern applies to all tenant-owned tables)

```sql
ALTER TABLE portfolios ENABLE ROW LEVEL SECURITY;
ALTER TABLE portfolios FORCE ROW LEVEL SECURITY;

-- SELECT: any active member of the tenant
CREATE POLICY portfolios_select ON portfolios
  FOR SELECT USING (is_tenant_member(tenant_id, 'viewer'));

-- INSERT: analyst or above
CREATE POLICY portfolios_insert ON portfolios
  FOR INSERT WITH CHECK (is_tenant_member(tenant_id, 'analyst'));

-- UPDATE: analyst or above
CREATE POLICY portfolios_update ON portfolios
  FOR UPDATE USING (is_tenant_member(tenant_id, 'analyst'));

-- DELETE: admin or above
CREATE POLICY portfolios_delete ON portfolios
  FOR DELETE USING (is_tenant_member(tenant_id, 'admin'));
```

#### `snapshots` (child table — derive tenant via JOIN)

```sql
ALTER TABLE snapshots ENABLE ROW LEVEL SECURITY;

CREATE POLICY snapshots_select ON snapshots
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM portfolios p
      WHERE p.id = snapshots.portfolio_id
        AND is_tenant_member(p.tenant_id, 'viewer')
    )
  );

CREATE POLICY snapshots_insert ON snapshots
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM portfolios p
      WHERE p.id = snapshots.portfolio_id
        AND is_tenant_member(p.tenant_id, 'analyst')
    )
  );

CREATE POLICY snapshots_delete ON snapshots
  FOR DELETE USING (
    EXISTS (
      SELECT 1 FROM portfolios p
      WHERE p.id = snapshots.portfolio_id
        AND is_tenant_member(p.tenant_id, 'admin')
    )
  );
```

#### `tenant_members`

```sql
ALTER TABLE tenant_members ENABLE ROW LEVEL SECURITY;

-- Any active member can see who else is in the tenant
CREATE POLICY tm_select ON tenant_members
  FOR SELECT USING (is_tenant_member(tenant_id, 'viewer'));

-- Only owner/admin can insert new members
CREATE POLICY tm_insert ON tenant_members
  FOR INSERT WITH CHECK (is_tenant_member(tenant_id, 'admin'));

-- Only owner/admin can update roles; cannot elevate to owner unless you are owner
CREATE POLICY tm_update ON tenant_members
  FOR UPDATE USING (is_tenant_member(tenant_id, 'admin'));

-- Only owner can delete members; owner cannot be deleted
CREATE POLICY tm_delete ON tenant_members
  FOR DELETE USING (
    is_tenant_member(tenant_id, 'owner')
    AND role != 'owner'
  );
```

#### `global_companies` (read-only for all)

```sql
ALTER TABLE companies ENABLE ROW LEVEL SECURITY;

-- All authenticated users can read
CREATE POLICY companies_select ON companies
  FOR SELECT USING (current_app_user_id() IS NOT NULL);

-- No INSERT/UPDATE/DELETE for regular users (service role only)
```

#### `audit_logs`

```sql
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- Active members can read their tenant's audit log
CREATE POLICY audit_select ON audit_logs
  FOR SELECT USING (
    tenant_id IS NULL  -- system-level events visible to all (login, etc.)
    OR is_tenant_member(tenant_id, 'viewer')
  );

-- Only the service role can insert (no direct user INSERT)
-- Enforced via GRANT, not policy
```

### 5.4 RLS Policy Table — All Tenant-Owned Tables

The `portfolios` policy pattern repeats for every directly-owned table:

| Table | SELECT min role | INSERT min role | UPDATE min role | DELETE min role |
|---|---|---|---|---|
| `entities` | viewer | analyst | analyst | admin |
| `portfolios` | viewer | analyst | analyst | admin |
| `notes` | viewer | analyst | analyst | admin |
| `catalysts` | viewer | analyst | analyst | admin |
| `triggers` | viewer | analyst | analyst | admin |
| `decisions` | viewer | analyst | analyst | admin |
| `watchlist` | viewer | analyst | analyst | admin |
| `themes` | viewer | analyst | analyst | admin |
| `private_investments` | viewer | analyst | analyst | admin |
| `private_equity_funds` | viewer | analyst | analyst | admin |
| `simulation_portfolios` | viewer | analyst | analyst | admin |
| `mf_portfolio_snapshots` | viewer | analyst | analyst | admin |
| `mf_performance_trackers` | viewer | analyst | analyst | admin |
| `goals` | viewer | analyst | analyst | admin |
| `rebalance_targets` | viewer | analyst | analyst | admin |
| `ai_insights` | viewer | analyst | analyst | admin |
| `debt_funds` | viewer | analyst | analyst | admin |
| `insurance_policies` | viewer | analyst | analyst | admin |
| `fixed_income_holdings` | viewer | analyst | analyst | admin |
| `manual_portfolios` | viewer | analyst | analyst | admin |
| `tenant_members` | viewer | admin | admin | owner |
| `tenant_invitations` | admin | admin | admin | admin |
| `audit_logs` | viewer | service only | service only | owner |

Child tables (`snapshots`, `equity_holdings`, `simulation_holdings`, etc.) use JOIN-based policies that derive the tenant from their parent.

---

## 6. API Route Refactor Plan

### 6.1 Core Middleware

Every tenant-aware route must pass through:

```typescript
// 1. Authentication check
function requireAuth(req, res, next) { ... }  // already exists

// 2. Tenant resolution — resolves tenant from session, verifies membership
async function resolveTenant(req, res, next) {
  const tenantId = req.session.activeTenantId;  // or from header X-Tenant-Id
  if (!tenantId) return res.status(400).json({ message: "No active tenant" });
  const membership = await storage.getTenantMembership(req.user.id, tenantId);
  if (!membership || membership.status !== 'active') {
    return res.status(403).json({ message: "Not a member of this tenant" });
  }
  req.tenantId = tenantId;
  req.tenantRole = membership.role;
  next();
}

// 3. Role gate factory
function requireRole(minRole: 'viewer'|'analyst'|'admin'|'owner') {
  return (req, res, next) => {
    if (!hasMinRole(req.tenantRole, minRole)) {
      return res.status(403).json({ message: "Insufficient role" });
    }
    next();
  };
}
```

**Rule:** `tenant_id` is **never trusted from the request body or query string.** It is always taken from `req.tenantId` (set by `resolveTenant` middleware from the server-side session).

### 6.2 Response Code Semantics

| Scenario | HTTP Code |
|---|---|
| Not logged in | 401 |
| Logged in, no active tenant | 400 |
| Logged in, not a member of the tenant | 403 |
| Record not found OR belongs to a different tenant | 404 (preferred over 403 to avoid ID enumeration) |
| Insufficient role (e.g. Viewer trying to POST) | 403 |

### 6.3 Route Classification

**Authentication routes** (no tenant context needed):
- `POST /api/login`
- `POST /api/logout`
- `POST /api/register`
- `GET /api/user`

**Tenant management routes** (tenant-aware, special middleware):
- `GET /api/tenants` — list user's tenants
- `POST /api/tenants` — create tenant (any authenticated user)
- `GET /api/tenants/:id` — viewer+
- `PATCH /api/tenants/:id` — owner only
- `DELETE /api/tenants/:id` — owner only
- `POST /api/tenants/:id/switch` — set active tenant in session
- `GET /api/tenants/:id/members` — viewer+
- `POST /api/tenants/:id/members` — admin+
- `PATCH /api/tenants/:id/members/:userId` — admin+ (role change)
- `DELETE /api/tenants/:id/members/:userId` — owner+ (or admin for non-owners)
- `POST /api/tenants/:id/invite` — admin+

**All existing business routes** become tenant-aware by:
1. Adding `requireAuth, resolveTenant` to the middleware chain
2. Replacing `getUserId(req)` / `getVisibleUserIds(req)` with `req.tenantId`
3. Filtering all storage queries by `tenant_id = req.tenantId`
4. Adding role gates (`requireRole('analyst')`) to POST/PATCH/DELETE

**Global / read-only routes** (no tenant filter, no auth required or auth-optional):
- `GET /api/etf/search`, `GET /api/etf/research`
- `GET /api/mf/search`, `GET /api/mf/research`
- `GET /api/search/securities`
- `GET /api/forecast/:ticker`
- `GET /api/forensic/:ticker`
- `GET /api/companies/:id/metrics`
- `GET /api/companies/:id/news`
- `GET /api/companies/:id/screener`
- `GET /api/pms-industry-schemes`
- `GET /api/pe-industry-funds`

---

## 7. Active Tenant Strategy

### 7.1 Recommendation: Session-Stored Active Tenant

Store `activeTenantId` in the server-side session (PostgreSQL-backed, never visible to the client as a writable field).

**Flow:**
1. On login, if the user belongs to exactly one tenant → auto-set `session.activeTenantId`
2. If the user belongs to multiple tenants → redirect to a **Tenant Selector** page before entering the app
3. On tenant switch → `POST /api/tenants/:id/switch` validates membership, updates `session.activeTenantId`, returns 200
4. Every API call reads `session.activeTenantId` server-side — the frontend cannot spoof this

### 7.2 Why Not URL-Based (`/t/:tenantSlug/...`)?

URL-based tenant routing (common in Slack, Notion, Linear) is cleaner for direct links but requires a larger URL refactor across all 150+ routes. For this app's architecture, session-based is lower risk and sufficient. URL-based can be adopted in a later phase if needed.

### 7.3 Anti-Spoofing Rules

- Never accept `tenant_id` from request body, query string, or headers for authorization decisions
- The only trusted source is `req.session.activeTenantId` after `resolveTenant` middleware validates membership
- Re-verify membership on every request (a kicked user's active session should be invalid immediately — check membership status on each call, not just on login)

### 7.4 Multi-Tenant Selector UI

Required when a user has ≥ 2 tenants. Show after login:
- List of tenant names with role badges
- "Continue as [tenant name]" button per tenant
- Accessible later via user menu → "Switch Workspace"

---

## 8. File Storage Plan

The app does not currently use persistent file storage (uploads are parsed server-side from multipart form data and discarded). If file storage is added in future:

### 8.1 Proposed Structure

```
tenants/{tenant_id}/
  users/{user_id}/
    uploads/{file_id}/{original_filename}
  shared/
    reports/{report_id}/{filename}
    cas-imports/{import_id}/{filename}
```

### 8.2 Security Rules

- **Private buckets only** — no public URLs
- **Signed URLs** with short TTL (15 minutes) for download links
- **Server-side access check** before generating any signed URL:
  1. Verify `req.tenantId` matches the `tenant_id` in the file path
  2. Verify user has at least Viewer role
- **Upload** requires Analyst role minimum
- **Delete** requires Admin role minimum
- **No cross-tenant path traversal** — reject any path containing `../` or a different `tenant_id`
- If adopting object storage (e.g., AWS S3, Replit Object Storage), apply storage RLS by prefix matching on `tenants/{tenant_id}/`

---

## 9. Audit Logging Plan

### 9.1 Events to Log

| Category | Events |
|---|---|
| Auth | `login.success`, `login.failure`, `logout`, `password.reset` |
| Tenant | `tenant.create`, `tenant.switch`, `tenant.settings.update`, `tenant.delete` |
| Members | `member.invite`, `member.invite.accept`, `member.role.change`, `member.remove` |
| Portfolios | `portfolio.create`, `portfolio.update`, `portfolio.delete` |
| Snapshots | `snapshot.create`, `snapshot.delete` |
| Holdings | `holding.update`, `holding.delete` |
| Investments | `private_investment.create`, `private_investment.update`, `private_investment.delete` |
| Valuations | `decision.create`, `decision.update` |
| AI | `ai_insight.generate`, `ai_insight.delete` |
| Reports | `report.export` |
| Files | `file.upload`, `file.delete` |
| Security | `auth.forbidden` (403 attempts), `auth.tenant_spoof_attempt` |

### 9.2 Implementation Pattern

```typescript
async function logAudit(params: {
  tenantId?: string;
  actorUserId: string;
  action: string;
  entityType?: string;
  entityId?: string;
  oldValues?: Record<string, unknown>;
  newValues?: Record<string, unknown>;
  req?: Request;
}) {
  await storage.createAuditLog({
    tenantId: params.tenantId,
    actorUserId: params.actorUserId,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    oldValues: params.oldValues ? JSON.stringify(params.oldValues) : null,
    newValues: params.newValues ? JSON.stringify(params.newValues) : null,
    ipAddress: params.req?.ip,
    userAgent: params.req?.headers['user-agent'],
  });
}
```

Audit writes are **fire-and-forget** (`.catch(console.error)`) — they must never block a user-facing response.

---

## 10. Migration Safety Plan

### Phase 1 — Create Tenant Infrastructure Tables

**Goal:** Add new tables without touching existing tables or data.

**Files affected:**
- `shared/schema.ts` — add `tenants`, `tenant_members`, `profiles`, `tenant_invitations`, `tenant_settings`, `audit_logs` table definitions
- `server/storage.ts` — add CRUD methods for new tables
- Run `npm run db:push`

**SQL migrations needed:**
- CREATE TABLE `tenants`
- CREATE TABLE `tenant_members`
- CREATE TABLE `profiles`
- CREATE TABLE `tenant_invitations`
- CREATE TABLE `tenant_settings`
- CREATE TABLE `audit_logs`

**Risks:** Low — additive only, no existing data touched.

**Rollback:** DROP the new tables.

**Tests:**
- Create a tenant, create a member, verify constraints

---

### Phase 2 — Create Default Tenants for Existing Users

**Goal:** Every existing user gets one personal tenant (Owner role).

**Files affected:**
- New migration script: `server/migrations/phase2-default-tenants.ts`

**SQL:**
```sql
-- One tenant per user
INSERT INTO tenants (name, slug)
SELECT username || '''s Workspace', lower(regexp_replace(username, '[^a-z0-9]', '-', 'g'))
FROM users
ON CONFLICT (slug) DO NOTHING;

-- Owner membership for each user
INSERT INTO tenant_members (tenant_id, user_id, role, status, joined_at)
SELECT t.id, u.id, 'owner', 'active', now()
FROM users u
JOIN tenants t ON t.name = u.username || '''s Workspace';
```

**Risks:** Low — only inserts into new tables.

**Rollback:** DELETE FROM tenant_members; DELETE FROM tenants;

**Tests:**
- COUNT(tenants) = COUNT(users)
- Every user has exactly one 'owner' tenant_member row

---

### Phase 3 — Backfill tenant_id into Existing Tables

**Goal:** Add nullable `tenant_id` column to every tenant-owned table and populate it.

**Files affected:**
- `shared/schema.ts` — add optional `tenant_id` to all affected table definitions
- `server/migrations/phase3-backfill-tenant-id.ts`
- Run `npm run db:push`

**SQL for each table (example: portfolios):**
```sql
ALTER TABLE portfolios ADD COLUMN tenant_id VARCHAR REFERENCES tenants(id);

UPDATE portfolios p
SET tenant_id = tm.tenant_id
FROM tenant_members tm
WHERE tm.user_id = p.user_id AND tm.role = 'owner';

-- Handle NULL user_id orphans (assign to admin tenant)
UPDATE portfolios
SET tenant_id = (SELECT id FROM tenants LIMIT 1)
WHERE tenant_id IS NULL;
```

Repeat for: `entities`, `notes`, `catalysts`, `triggers`, `decisions`, `watchlist`, `themes`, `private_investments`, `private_equity_funds`, `simulation_portfolios`, `mf_portfolio_snapshots`, `mf_performance_trackers`, `goals`, `rebalance_targets`, `ai_insights`, `debt_funds`, `insurance_policies`, `fixed_income_holdings`, `researched_equities`, `manual_portfolios`, `peers`.

**Risks:** Medium — modifies live tables. Run during low-traffic period. Take a database snapshot before.

**Rollback:** ALTER TABLE x DROP COLUMN tenant_id; (safe while nullable)

**Tests:**
- `SELECT COUNT(*) FROM portfolios WHERE tenant_id IS NULL` → 0 for each table

---

### Phase 4 — Add NOT NULL Constraints

**Goal:** Harden schema after verifying zero NULLs.

**Files affected:**
- `server/migrations/phase4-not-null.ts`

**SQL:**
```sql
ALTER TABLE portfolios ALTER COLUMN tenant_id SET NOT NULL;
-- Repeat for each table
```

**Risks:** Medium — will fail if any NULL remains. Verify counts in Phase 3 first.

**Rollback:** `ALTER TABLE x ALTER COLUMN tenant_id DROP NOT NULL;`

**Tests:**
- Attempt INSERT without tenant_id → expect constraint failure

---

### Phase 5 — Add Indexes

**Goal:** Add performance indexes on `tenant_id` columns.

```sql
CREATE INDEX CONCURRENTLY idx_portfolios_tenant    ON portfolios(tenant_id);
CREATE INDEX CONCURRENTLY idx_snapshots_portfolio   ON snapshots(portfolio_id); -- may already exist
-- Repeat for each table
```

Use `CONCURRENTLY` to avoid table locks on live data.

**Risks:** Low — CONCURRENTLY is non-blocking.

**Rollback:** DROP INDEX CONCURRENTLY.

---

### Phase 6 — Refactor API Routes to Tenant-Aware Access

**Goal:** Update all 150+ routes to use `resolveTenant` middleware and `req.tenantId`.

**Files affected:**
- `server/routes.ts` — primary refactor
- `server/storage.ts` — update all query methods to accept `tenantId` parameter
- `client/src/` — add tenant selector UI, update API calls if needed

**Approach:**
- Add `resolveTenant` middleware globally after `requireAuth`
- Replace all `userId` filters in storage methods with `tenantId` filters
- Add role gates to all mutating routes
- Set `tenant_id = req.tenantId` on all INSERT operations (never from request body)
- Update session logic to store `activeTenantId`

**Risks:** High — touching every route. Must be done behind a feature flag or in a branch. Requires thorough testing.

**Rollback:** Revert to pre-Phase-6 commit.

**Tests:** Full test plan from §11.

---

### Phase 7 — Enable RLS in Report-Only Mode

**Goal:** Enable RLS with `PERMISSIVE` initial mode — log violations but don't block.

**SQL:**
```sql
-- Create RLS role but grant broad access initially
ALTER TABLE portfolios ENABLE ROW LEVEL SECURITY;
CREATE POLICY portfolios_all_permissive ON portfolios
  FOR ALL USING (true);  -- Allow everything initially, just to enable RLS infrastructure
```

Monitor query logs for unexpected access patterns before tightening.

**Risks:** Low — permissive policies don't restrict access yet.

---

### Phase 8 — Enable Full RLS

**Goal:** Replace permissive policies with restrictive tenant-scoped policies from §5.

**SQL:** Apply all policies from §5.3.

**Files affected:**
- New migration: `server/migrations/phase8-rls-policies.sql`
- Update DB connection to set `app.current_user_id` and `app.current_tenant_id` per request

**Risks:** High — incorrect session variable setup will break all queries. Test in staging first.

**Rollback:** DROP all RLS policies; DISABLE ROW LEVEL SECURITY on each table.

---

### Phase 9 — Tenant Switching UI

**Goal:** Add tenant selector page and workspace switcher to the UI.

**Files affected:**
- `client/src/pages/TenantSelect.tsx` (new)
- `client/src/components/layout/SidebarLayout.tsx` — add workspace switcher to user menu
- `server/routes.ts` — add `POST /api/tenants/:id/switch`

**Risks:** Low — UI-only, no data changes.

---

### Phase 10 — Audit Logs

**Goal:** Instrument all significant mutations with `logAudit()` calls.

**Files affected:**
- `server/routes.ts` — add audit calls to all create/update/delete routes
- `client/src/pages/AuditLog.tsx` (new page for owner/admin)

**Risks:** Low — fire-and-forget, failures are logged but don't affect user flow.

---

## 11. Security Test Plan

### Test Setup

```
Tenant A: owner = UserA, member = UserB (Analyst), member = UserC (Viewer)
Tenant B: owner = UserD (no relationship to Tenant A users)
All created with test portfolios, snapshots, holdings
```

### Test Cases

| # | Test | Method | Expected Result |
|---|---|---|---|
| T1 | UserD reads `GET /api/snapshots` | Set active tenant = Tenant B | Returns only Tenant B snapshots |
| T2 | UserD reads `GET /api/snapshots` after setting `activeTenantId=TenantA` in session manually | Forge session | 403 — `resolveTenant` rejects non-member |
| T3 | UserD calls `PATCH /api/portfolios/<TenantA-portfolio-id>` | Direct API call | 404 (tenant filter hides the record) |
| T4 | UserD calls `DELETE /api/portfolios/<TenantA-portfolio-id>` | Direct API call | 404 |
| T5 | UserD calls `DELETE /api/snapshots/<TenantA-snapshot-id>` | Direct API call | 404 |
| T6 | UserD calls `PATCH /api/holdings/<TenantA-holding-id>` | Direct API call | 404 |
| T7 | UserC (Viewer) calls `POST /api/portfolios` | Direct API call | 403 — insufficient role |
| T8 | UserC (Viewer) calls `PATCH /api/portfolios/<id>` | Direct API call | 403 — insufficient role |
| T9 | UserC (Viewer) calls `DELETE /api/portfolios/<id>` | Direct API call | 403 — insufficient role |
| T10 | UserB (Analyst) tries to invite a new user | `POST /api/tenants/:id/members` | 403 — insufficient role |
| T11 | UserB (Admin) tries to change UserA's role | `PATCH /api/tenants/:id/members/UserA` | 403 — cannot change Owner |
| T12 | UserD (suspended from Tenant B) calls any Tenant B route | Direct API call | 403 — membership status = suspended |
| T13 | Direct DB query as `app_rls_role` without setting session vars | `SELECT * FROM portfolios` | 0 rows (RLS filters all) |
| T14 | Direct DB query as `app_rls_role` with wrong tenant in session var | `SET LOCAL app.current_tenant_id='TenantA'; SELECT * FROM portfolios` | Only Tenant A rows (if user is member) |
| T15 | Frontend sends `{"tenant_id": "TenantB"}` in POST body | `POST /api/portfolios` with foreign tenant_id | Record created with `req.tenantId` (Tenant A) — frontend value ignored |

### Regression Tests (Existing Functionality)

| # | Test |
|---|---|
| R1 | UserA can read their own portfolios, snapshots, holdings |
| R2 | UserA can create a portfolio, add a snapshot, delete the snapshot |
| R3 | UserB (Analyst) can create a portfolio in Tenant A |
| R4 | UserB (Admin of Tenant A) can delete a portfolio in Tenant A |
| R5 | Stock forecasting tool works (no tenant context needed — global route) |
| R6 | MF research tool works (global route) |
| R7 | Login/logout flows unaffected |

---

## 12. Summary of Files Likely Affected

| File | Change Type |
|---|---|
| `shared/schema.ts` | Add new tables, add `tenant_id` to existing tables |
| `server/storage.ts` | Add tenant-aware CRUD methods, update all queries |
| `server/routes.ts` | Add `resolveTenant` middleware, role gates, `req.tenantId` everywhere |
| `server/index.ts` | Serve tenant context to DB connection (set session vars) |
| `server/auth.ts` | On login, resolve and set `activeTenantId` in session |
| `client/src/App.tsx` | Add Tenant Select route, protect app routes |
| `client/src/pages/TenantSelect.tsx` | New page |
| `client/src/pages/Settings.tsx` | Add tenant management section |
| `client/src/components/layout/SidebarLayout.tsx` | Add workspace switcher |
| `client/src/lib/queryClient.ts` | No change needed (tenant is server-side) |
| `server/migrations/phase*.ts` | New migration scripts per phase |
| `SECURITY_AUDIT.md` | Update with RLS status per phase |

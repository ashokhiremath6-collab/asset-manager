# PostgreSQL Row Level Security — Implementation Plan

**Date:** 2026-05-19  
**Status:** Plan only — no code, no migrations, no RLS enabled.  
**Prerequisite phases completed:** 6B-5, 6B-6, tenant_id NOT NULL migration (26 tables)

---

## 1. Table Classification

### Group A — Tenant-owned, RLS-ready (23 tables)

These tables have `tenant_id NOT NULL` and all write paths stamp `tenantId` server-side. Standard per-row tenant isolation policies apply.

| Table | Rows | Notes |
|---|---:|---|
| `ai_insights` | 0 | |
| `audit_events` | 0 | Tenant-scoped audit trail — RLS applies |
| `catalysts` | 0 | Attached to global `companies`, but row is tenant-owned |
| `debt_funds` | 6 | |
| `decisions` | 0 | |
| `entities` | 0 | Core tenant table |
| `fixed_income_holdings` | 1 | |
| `goals` | 0 | |
| `insurance_policies` | 1 | |
| `manual_portfolios` | 0 | |
| `mf_performance_trackers` | 0 | |
| `mf_portfolio_snapshots` | 0 | |
| `notes` | 0 | Attached to global `companies`, but row is tenant-owned |
| `peers` | 15 | Attached to global `companies`, but row is tenant-owned |
| `portfolios` | 3 | Root tenant boundary table |
| `private_equity_funds` | 0 | |
| `private_investments` | 0 | |
| `rebalance_targets` | 0 | |
| `researched_equities` | 0 | |
| `simulation_portfolios` | 0 | |
| `themes` | 0 | |
| `triggers` | 0 | |
| `watchlist` | 0 | |

### Group B — Tenant-management tables (5 tables, special policies)

| Table | tenant_id? | Notes |
|---|---|---|
| `tenants` | none | Users may only see tenants they are active members of |
| `tenant_members` | NOT NULL | Users may see members of their own tenant |
| `tenant_invitations` | NOT NULL | Users may see invitations for their own tenant |
| `tenant_settings` | NOT NULL | One row per tenant; read by members, write by owner/admin |
| `profiles` | none (user_id only) | Users may only see their own profile |

### Group C — Global/reference/cache tables (no RLS — 19 tables)

These tables hold market data, reference data, or cross-tenant shared data. Applying RLS would break global lookups and background jobs.

| Table | Reason |
|---|---|
| `companies` | Global reference — shared across all tenants |
| `entity_aliases` | Global reference for ticker resolution |
| `users` | Auth table — managed by Passport, not tenant-scoped |
| `app_settings` | Global application configuration |
| `session` | Passport session store — must remain unrestricted |
| `system_cache` | Global market data cache |
| `groups` / `group_members` | Legacy user-group system, predates tenant model |
| `snapshots` | Child of `portfolios` — no own `tenant_id` (see §3 on child tables) |
| `equity_holdings` | Child of `snapshots` — inherits scope via portfolio FK |
| `simulation_holdings` | Child of `simulation_portfolios` — inherits scope |
| `mf_snapshot_funds` | Child of `mf_portfolio_snapshots` — inherits scope |
| `theme_companies` | Join table for tenant-owned `themes` (handle via parent) |
| `theme_sources` | Same |
| `pe_industry_funds` | Seeded global reference data |
| `pms_industry_schemes` | Seeded global reference data |
| `pms_cash_flows` | PMS analytics — no tenant_id |
| `pms_churn` | PMS analytics — no tenant_id |
| `mf_manager_history` | Global MF reference data |
| `mf_performance_checkpoints` | Global MF cache |
| `manual_transactions` | No tenant_id |

### Group D — Hybrid table needing redesign before RLS (1 table)

| Table | Issue |
|---|---|
| `mutual_fund_data` | `tenant_id` is nullable. 18 `upsertMutualFundData` call-sites exist — many from bulk-metrics background jobs, warmup, and MF research routes that run without tenant context. Some rows are global NAV cache; others are tenant-specific annotations. RLS cannot be applied until the global-cache vs. tenant-overlay architecture is resolved. |

### Group E — Audit/system tables with special handling (2 tables)

| Table | Handling |
|---|---|
| `audit_events` | `tenant_id NOT NULL` — treat as Group A. Full tenant-isolation RLS applies. |
| `audit_logs` | `tenant_id` nullable with `onDelete: "set null"`. Permanently nullable by design. Do not enable RLS. Records must survive tenant deletion. |

---

## 2. Session Context Design

### The challenge

The app uses a `pg.Pool` (node-postgres connection pool). Queries are executed via Drizzle ORM and dispatched to whatever pool connection is available. Without a mechanism to stamp the active tenant on the PostgreSQL session, RLS policies have no way to know which tenant's rows to expose.

### Option A — `SET LOCAL` inside a transaction (Recommended)

For every request that touches tenant-owned tables, wrap the DB work in a transaction and set PostgreSQL local session variables using `SET LOCAL`:

```sql
BEGIN;
SET LOCAL app.active_tenant_id = '<tenant_uuid>';
SET LOCAL app.current_user_id = '<user_uuid>';
-- ... all tenant queries here ...
COMMIT;
```

`SET LOCAL` is **connection-safe**: the value only exists for the duration of the current transaction. When the transaction ends (COMMIT or ROLLBACK), the values disappear. The pool connection returns to the pool with no tenant state. This eliminates cross-request tenant leakage entirely.

**Advantages:**
- Zero tenant leakage between requests regardless of pool connection reuse
- Works with any connection pooler (pgBouncer in transaction mode)
- No database roles or per-tenant schema required
- Integrates cleanly with existing Drizzle ORM

**Disadvantages:**
- Every tenant-aware query must run inside a transaction (adds one BEGIN/COMMIT per request)
- Global/public queries (market data, company lookups) need a bypass path
- Background jobs need explicit handling (see §6)

**How RLS policies read the value:**

```sql
current_setting('app.active_tenant_id', true)
-- The second argument (true) returns '' instead of raising an error when not set
```

### Option B — Application-level filtering only (Current approach — not RLS)

The current architecture. `resolveActiveTenantId` returns the tenant ID at the route level and passes it as a `WHERE tenant_id = $1` clause in all storage queries. This works for authenticated routes but provides no database-enforced isolation — a bug in any route could return cross-tenant data.

**Not recommended for production multi-tenant isolation.** Keep as a defence-in-depth layer but not the sole enforcement mechanism.

### Option C — Per-tenant database roles

Create a PostgreSQL role per tenant and switch roles per request. Rejected for this app:
- Requires provisioning a DB role when a new tenant is created
- Incompatible with standard connection pooling
- Unmanageable at scale

### Recommendation

**Option A with application-level filtering retained as defence-in-depth.** The `resolveActiveTenantId` + `assertRecordBelongsToTenant` layer stays in place even after RLS is enabled. Two independent checks are better than one.

### Security guarantees

| Threat | Mitigation |
|---|---|
| Tenant spoofing via request body | Already blocked — `tenantId` is never accepted from frontend |
| Cross-tenant query via missing WHERE clause | RLS policy blocks at DB layer regardless of app code |
| Context leak via pooled connection | `SET LOCAL` clears values at transaction end |
| Unauthenticated RLS bypass | RLS policy returns no rows when `current_setting` is empty string |
| Background job context bleed | Bypass role (see §6) — no SET LOCAL called at all |

---

## 3. Child Tables Without `tenant_id`

Four tables (`snapshots`, `equity_holdings`, `simulation_holdings`, `mf_snapshot_funds`) have no `tenant_id` column but are child records of tenant-owned parent tables. Options:

**Option A — Add `tenant_id` to child tables** (denormalization)  
Clean but requires adding columns, a backfill migration, and updating all insert paths.

**Option B — RLS via EXISTS subquery** (recommended for Phase 7)

```sql
-- Example for equity_holdings
CREATE POLICY equity_holdings_tenant_isolation ON equity_holdings
  USING (
    EXISTS (
      SELECT 1 FROM snapshots s
      JOIN portfolios p ON p.id = s.portfolio_id
      WHERE s.id = equity_holdings.snapshot_id
        AND p.tenant_id = current_setting('app.active_tenant_id', true)
    )
  );
```

This enforces tenant isolation without schema changes. The FK chain provides the boundary: `equity_holdings → snapshots → portfolios → tenant_id`.

---

## 4. `withTenantContext` Helper Design

The core primitive that all tenant-aware queries should use in Phase 7+.

### Proposed signature

```typescript
// server/tenantContext.ts (addition)

import { db } from "./db";
import { sql } from "drizzle-orm";

/**
 * Run a callback inside a transaction with PostgreSQL session variables set.
 *
 * Sets SET LOCAL app.active_tenant_id and app.current_user_id so RLS
 * policies can enforce tenant isolation at the database layer.
 *
 * SET LOCAL ensures values are cleared when the transaction ends —
 * no tenant context leaks across pooled connections.
 *
 * Security: tenantId and userId must be resolved server-side (e.g. via
 * resolveActiveTenantId). Never pass values from req.body.
 *
 * @param tenantId  Verified active tenant ID from resolveActiveTenantId
 * @param userId    Authenticated user ID from getUserId(req)
 * @param callback  Function receiving the transaction handle
 */
export async function withTenantContext<T>(
  tenantId: string,
  userId: string,
  callback: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<T>
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL app.active_tenant_id = ${tenantId}`);
    await tx.execute(sql`SET LOCAL app.current_user_id = ${userId}`);
    return callback(tx);
  });
}
```

### Usage pattern (route handler, after Phase 7A)

```typescript
app.get("/api/portfolios", async (req, res) => {
  const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
  const userId = getUserId(req);

  const data = await withTenantContext(tenantId, userId, async (tx) => {
    return tx.select().from(portfolios);
    // RLS policy filters automatically — no WHERE clause needed
  });
  res.json(data);
});
```

### Bypass for global/reference queries

Global market data routes that don't touch tenant-owned tables do **not** use `withTenantContext`. They continue to use `db` directly. When `app.active_tenant_id` is not set, `current_setting('app.active_tenant_id', true)` returns `''`. RLS policies on tenant tables will return no rows — acceptable because global routes don't query tenant tables.

### Bypass for background jobs

```typescript
export async function withSystemContext<T>(
  callback: (tx: ...) => Promise<T>
): Promise<T> {
  // No SET LOCAL — transaction runs without tenant context.
  // This is safe ONLY for tables that have no RLS policy or use BYPASSRLS role.
  return db.transaction(callback);
}
```

---

## 5. Draft RLS Policy Templates

### 5.1 Standard tenant-owned table

```sql
-- Enable RLS
ALTER TABLE <table_name> ENABLE ROW LEVEL SECURITY;
ALTER TABLE <table_name> FORCE ROW LEVEL SECURITY;  -- applies to table owner too

-- SELECT: any active member can read their tenant's rows
CREATE POLICY <table_name>_select ON <table_name>
  FOR SELECT
  USING (
    tenant_id = current_setting('app.active_tenant_id', true)
  );

-- INSERT: analyst or above can insert; tenant_id must match session
CREATE POLICY <table_name>_insert ON <table_name>
  FOR INSERT
  WITH CHECK (
    tenant_id = current_setting('app.active_tenant_id', true)
  );

-- UPDATE: analyst or above; row must belong to active tenant
CREATE POLICY <table_name>_update ON <table_name>
  FOR UPDATE
  USING (
    tenant_id = current_setting('app.active_tenant_id', true)
  )
  WITH CHECK (
    tenant_id = current_setting('app.active_tenant_id', true)
  );

-- DELETE: analyst or above
CREATE POLICY <table_name>_delete ON <table_name>
  FOR DELETE
  USING (
    tenant_id = current_setting('app.active_tenant_id', true)
  );
```

> **Role enforcement note:** RLS policies enforce tenant boundary (rows). Viewer/analyst/admin enforcement (operations) remains at the application layer via `checkTenantRole`. Duplicating role logic in SQL policies is complex and brittle; the defence-in-depth model is: app layer enforces roles, DB layer enforces tenant boundaries.

### 5.2 Tenant-management: `tenants` table

```sql
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;

-- Users may only SELECT tenants they actively belong to
CREATE POLICY tenants_select ON tenants
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM tenant_members
      WHERE tenant_members.tenant_id = tenants.id
        AND tenant_members.user_id    = current_setting('app.current_user_id', true)
        AND tenant_members.status     = 'active'
    )
  );

-- No direct INSERT/UPDATE/DELETE — tenants are created via application code
```

### 5.3 Tenant-management: `tenant_members`

```sql
ALTER TABLE tenant_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_members FORCE ROW LEVEL SECURITY;

-- Members can see other members of their own tenant
CREATE POLICY tenant_members_select ON tenant_members
  FOR SELECT
  USING (
    tenant_id = current_setting('app.active_tenant_id', true)
  );

-- Only application code inserts/updates/deletes members (owner/admin enforced at app layer)
CREATE POLICY tenant_members_insert ON tenant_members
  FOR INSERT
  WITH CHECK (
    tenant_id = current_setting('app.active_tenant_id', true)
  );

CREATE POLICY tenant_members_update ON tenant_members
  FOR UPDATE
  USING  (tenant_id = current_setting('app.active_tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.active_tenant_id', true));

CREATE POLICY tenant_members_delete ON tenant_members
  FOR DELETE
  USING  (tenant_id = current_setting('app.active_tenant_id', true));
```

### 5.4 Tenant-management: `tenant_settings`, `tenant_invitations`

Same pattern as `tenant_members` — rows must match `app.active_tenant_id`.

### 5.5 Child tables (via EXISTS chain)

```sql
-- equity_holdings (no tenant_id column)
ALTER TABLE equity_holdings ENABLE ROW LEVEL SECURITY;
ALTER TABLE equity_holdings FORCE ROW LEVEL SECURITY;

CREATE POLICY equity_holdings_tenant ON equity_holdings
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM snapshots s
      JOIN portfolios p ON p.id = s.portfolio_id
      WHERE s.id = equity_holdings.snapshot_id
        AND p.tenant_id = current_setting('app.active_tenant_id', true)
    )
  );
```

Apply same pattern to `snapshots`, `simulation_holdings`, `mf_snapshot_funds`, `theme_companies`, `theme_sources`.

---

## 6. Background Jobs and System Tasks

### Current background tasks identified

| Task | Location | Tables written | Tenant context |
|---|---|---|---|
| Benchmark warmup | `server/index.ts` L226/232 | `system_cache` (global) | None needed |
| `seedEntities` | startup, `server/routes.ts` L292 | `companies`, `entities` | None (global seed) |
| `seedCompaniesFromHoldings` | startup + triggered | `companies` | None (global seed) |
| `seedPmsIndustrySchemes` | startup | `pms_industry_schemes` | None (global seed) |
| `seedPeIndustryFunds` | startup | `pe_industry_funds` | None (global seed) |
| `upsertMutualFundData` | 18 call-sites, many in bulk-metrics & MF research routes | `mutual_fund_data` | None (hybrid table) |
| `runBulkMetricsFetch` | routes.ts L1814 | None (reads only) | Uses `getVisibleUserIds` |
| AI insight generation | routes.ts L6590 | `ai_insights` | Has tenant context ✅ |
| MF decision engine | routes.ts L5410 | Various reads | Has tenant context ✅ |

### Handling strategy

**Approach 1 — BYPASSRLS application role (recommended)**

Create a dedicated application database role that has `BYPASSRLS` privilege. Use it for background jobs and system tasks that touch global/reference tables.

```sql
-- Run once during setup
CREATE ROLE app_service_role WITH LOGIN PASSWORD '...' BYPASSRLS;
GRANT ALL ON ALL TABLES IN SCHEMA public TO app_service_role;
```

The main application role does NOT have `BYPASSRLS`. Background jobs connect using `app_service_role`.

**Approach 2 — Explicit `SET LOCAL` bypass within transaction**

For background jobs that need to write to tenant tables (future use case), loop over tenants and call `withTenantContext` for each:

```typescript
// Example: future per-tenant background enrichment
const allTenants = await db.select().from(tenants);
for (const tenant of allTenants) {
  await withTenantContext(tenant.id, SYSTEM_USER_ID, async (tx) => {
    // process this tenant's data
  });
}
```

**Approach 3 — RLS exemption via GUC flag**

For one-off system writes, set a GUC that RLS policies check:

```sql
SET LOCAL app.bypass_rls = 'true';
-- policy: USING (tenant_id = ... OR current_setting('app.bypass_rls', true) = 'true')
```

This is fragile and not recommended for production. Use BYPASSRLS role instead.

### `upsertMutualFundData` — special case

With 18 call-sites scattered across routes and background code, `mutual_fund_data` **cannot** have RLS applied before its architecture is resolved (see §7). All 18 callers should be routed through `app_service_role` or exempted from RLS via the BYPASSRLS role for the foreseeable future.

---

## 7. `mutual_fund_data` Architecture Recommendation

### Current state

`mutual_fund_data` stores both global fund data (NAV, expense ratio, returns, benchmark, category — fetched from AMFI/Groww/mfapi.in) and potential per-tenant annotations (`prospectNotes`, `categoryOutlook`). There are 18 write call-sites, most without tenant context.

### Options

**Option A — Keep as global public table (no RLS)**

Remove `tenant_id` column from `mutual_fund_data`. Treat it as purely global NAV/fund cache. Tenant-specific annotations move elsewhere (or are dropped).

- Simplest. Eliminates the hybrid problem entirely.
- Loss: per-tenant `prospectNotes` and `categoryOutlook` annotations.
- Gain: all 18 upsert callers work without any changes.

**Option B — Split table (recommended long-term)**

```
global_mutual_funds        -- NAV, returns, expense ratio, AUM, etc. (no tenant_id)
tenant_fund_annotations    -- tenant_id NOT NULL, companyId FK, prospectNotes, categoryOutlook
```

- Clean separation: global cache is unrestricted; tenant annotations have full RLS.
- All 18 background upsert callers write to `global_mutual_funds`.
- Tenant-specific views write to `tenant_fund_annotations`.
- Requires schema migration and update to all 18 write paths + read joins.

**Option C — Keep tenant_id nullable (current state)**

`mutual_fund_data` rows created by background jobs have `tenant_id = NULL`; rows created in tenant context have `tenant_id` set. An RLS policy would need to permit `tenant_id IS NULL OR tenant_id = current_setting(...)` — effectively allowing all background-created rows to be readable by anyone, which defeats isolation for annotated rows.

- Works for the cache use case.
- Ambiguous: nullable rows are globally visible to all tenants.
- Cannot enforce annotation privacy.

### Recommendation

**Phase 7 decision: Option B (split table).** This is the correct long-term design. Phase 7 should begin with Option C as the interim state (current — no change needed) while the split is planned. Option B migration can be executed as a standalone sub-phase before Phase 7D/7E.

---

## 8. Audit Log Recommendations

### `audit_events` (tenant_id NOT NULL)

Full RLS applies. This is a tenant-owned table. Members can see their tenant's audit trail. Writers must be within tenant context. Apply standard Group A policy (§5.1).

### `audit_logs` (tenant_id nullable, onDelete: "set null")

**Do not enable RLS on `audit_logs`.** This table is the system-level audit trail, designed to survive tenant deletion (hence `onDelete: "set null"`). Rows with `tenant_id = NULL` represent system events. A tenant-aware RLS policy would either:
- Block null-tenant rows from being visible (breaking system event logging)
- Require `(tenant_id = ... OR tenant_id IS NULL)` which makes system events globally readable (undesirable)

`audit_logs` should remain unrestricted at the DB layer. Access control is enforced at the application layer (only server internals write to it; no public read API).

---

## 9. Risk Assessment

### Critical risks if RLS is enabled too early

| Risk | Tables affected | Consequence |
|---|---|---|
| Route queries not wrapped in `withTenantContext` | All tenant-owned tables | Queries return empty resultset (RLS silently filters) — UI shows blank data |
| Background seed jobs run without BYPASSRLS | `companies`, global tables | Seed fails with permission error or silently inserts nothing |
| `upsertMutualFundData` callers without tenant context | `mutual_fund_data` | If RLS applied: upserts fail or return no rows; NAV data stops updating |
| `drizzle-kit push` schema migrations | All tables | `drizzle-kit` uses the main DB connection — if RLS is on, schema changes require BYPASSRLS |
| `bulk-metrics` (`runBulkMetricsFetch`) | `portfolios`, holdings | Runs without tenant context — returns empty data if RLS is on |
| `GET /api/companies/bulk-metrics` | `portfolios`, `entities` | No `resolveActiveTenantId` guard — empty results |
| `PATCH/DELETE /api/catalysts/:id` etc. | `catalysts`, `triggers`, peers | No ownership check — update would silently fail (no rows match) |
| Connection pool reuse with SET (not LOCAL) | All | Cross-request tenant leakage — catastrophic; prevented by using SET LOCAL |
| Dashboard aggregation | `portfolios`, `entities` | Some aggregation routes run outside `withTenantContext` — return empty |
| AI/MF decision engine | Many | Routes already have tenant context ✅ — low risk |

### Specific routes requiring `withTenantContext` wrap before Phase 7C

From the ~110 unguarded routes, those touching tenant-owned tables:

- `GET /api/snapshots/:id`, `GET /api/snapshots/:id/holdings` — snapshot data
- `DELETE /api/snapshots/:id` — portfolio data
- `PATCH /api/catalysts/:id`, `DELETE /api/catalysts/:id` — no ownership guard
- `PATCH /api/triggers/:id`, `DELETE /api/triggers/:id` — no ownership guard
- `DELETE /api/peers/:id` — no ownership guard
- `GET /api/companies/bulk-metrics` — uses `getVisibleUserIds` not tenant context
- `PATCH /api/decisions/:id` — no tenant guard on update
- `PATCH /api/watchlist/:id`, `DELETE /api/watchlist/:id` — no ownership guard on update/delete

These must have `withTenantContext` added **before** RLS is enabled on their respective tables.

---

## 10. Phased RLS Rollout

### Phase 7A — Infrastructure (prerequisite for all other phases)

1. Implement `withTenantContext(tenantId, userId, callback)` in `server/tenantContext.ts`
2. Create `app_service_role` in PostgreSQL with `BYPASSRLS`
3. Wire background jobs (seed, warmup) to use service role connection
4. Test on one harmless read-only route (`GET /api/themes`) — verify data returns correctly via `withTenantContext` and is empty when context not set

**Gate:** App starts cleanly; themes data loads for Default Workspace; themes route returns empty without tenant context.

### Phase 7B — Low-risk pilot tables (notes, themes, rebalance_targets)

1. Add `withTenantContext` wrapper to all notes, themes, and rebalance-targets routes
2. Enable RLS on `notes`, `themes`, `rebalance_targets`
3. Verify data loads in UI; verify cross-tenant isolation in test

**Gate:** Notes and themes load in Default Workspace. No existing data regression.

### Phase 7C — Core portfolio tables

1. Add `withTenantContext` to all portfolio, entity, decision, watchlist routes
2. Resolve unguarded PATCH/DELETE routes (catalysts, triggers, peers, watchlist, decisions) — add ownership checks
3. Enable RLS on `portfolios`, `entities`, `decisions`, `watchlist`
4. Test: portfolio list loads; holdings load; bulk-metrics still works (BYPASSRLS)

**Gate:** All portfolio data loads. Bulk-metrics confirmed working via service role.

### Phase 7D — Remaining tenant-owned tables (16 tables)

Enable RLS on: `catalysts`, `triggers`, `peers`, `goals`, `debt_funds`, `fixed_income_holdings`, `insurance_policies`, `manual_portfolios`, `private_investments`, `private_equity_funds`, `mf_performance_trackers`, `mf_portfolio_snapshots`, `simulation_portfolios`, `researched_equities`, `ai_insights`, `audit_events`

Add `withTenantContext` to any routes not yet wrapped.

**Gate:** All pages load without blank data. Tenant A cannot see Tenant B data.

### Phase 7E — Child tables via EXISTS chain

Enable RLS on `snapshots`, `equity_holdings`, `simulation_holdings`, `mf_snapshot_funds`, `theme_companies`, `theme_sources` using EXISTS subquery policies (§3).

**Gate:** Snapshot views and equity holdings display correctly.

### Phase 7F — Tenant-management tables

Enable RLS on `tenants`, `tenant_members`, `tenant_invitations`, `tenant_settings`. These require careful testing — a misconfigured policy that blocks the owner from seeing their own tenant will lock them out.

**Gate:** Login works. Tenant switcher works. Invitation flow works.

### Phase 7G — `mutual_fund_data` split + RLS (after Option B migration)

Only after the `global_mutual_funds` / `tenant_fund_annotations` split is implemented:
1. Enable RLS on `tenant_fund_annotations`
2. No RLS on `global_mutual_funds`

**Gate:** MF research, decision engine, NAV updates all work correctly.

### Phase 7H — Remove `assertRecordBelongsToTenant` null passthrough

The null-passthrough in `assertRecordBelongsToTenant` was a safety net for legacy rows. After RLS is fully operational on all tenant tables, this passthrough is redundant. Remove it.

```typescript
// Before (current)
if (record.tenantId !== null && record.tenantId !== undefined && record.tenantId !== tenantId) {
  res.status(404).json({ message: "Not found" });
  return false;
}

// After (Phase 7H)
if (record.tenantId !== tenantId) {
  res.status(404).json({ message: "Not found" });
  return false;
}
```

---

## 11. Test Plan

### Isolation tests (run against two distinct tenants)

| Test | Method | Expected |
|---|---|---|
| Tenant A cannot SELECT Tenant B's portfolios | Call `GET /api/portfolios` authenticated as Tenant A user | Returns only Tenant A portfolios |
| Tenant A cannot SELECT Tenant B's entities | `GET /api/entities` as Tenant A | Returns only Tenant A entities |
| Tenant A cannot INSERT into Tenant B | POST to create portfolio with hardcoded Tenant B `tenantId` in body | Server-resolved tenantId used; row created under Tenant A |
| Tenant A cannot UPDATE Tenant B rows | PATCH a portfolio ID belonging to Tenant B | 404 (assertRecordBelongsToTenant + RLS both block) |
| Tenant A cannot DELETE Tenant B rows | DELETE a portfolio ID belonging to Tenant B | 404 |
| Unauthenticated request returns empty | GET /api/portfolios without session | 401 (resolveActiveTenantId blocks before any query) |

### Role tests

| Test | Method | Expected |
|---|---|---|
| Viewer cannot create portfolio | POST /api/portfolios as viewer | 403 (checkTenantRole) |
| Viewer cannot create goal | POST /api/goals as viewer | 403 |
| Viewer can read portfolios | GET /api/portfolios as viewer | 200 with data |
| Analyst can create portfolio | POST /api/portfolios as analyst | 201 |
| Admin can invite member | POST /api/tenants/:id/invite as admin | 200 |
| Analyst cannot invite member | Same as above as analyst | 403 |
| Admin cannot remove owner | DELETE /api/tenant-members/:id on owner as admin | 403 (application guard) |
| Owner can change settings | PATCH /api/tenant-settings as owner | 200 |

### Isolation at DB layer (verify RLS is active)

```sql
-- Set context to Tenant A
BEGIN;
SET LOCAL app.active_tenant_id = '<tenant_a_id>';
SET LOCAL app.current_user_id  = '<user_id>';
SELECT id, tenant_id FROM portfolios;
-- Expected: only Tenant A rows
COMMIT;

-- No context set
BEGIN;
SELECT id, tenant_id FROM portfolios;
-- Expected: 0 rows (RLS filters all rows when current_setting returns '')
COMMIT;
```

### Connection pool / context leak test

1. Make an authenticated request as Tenant A
2. Immediately make an unauthenticated request (no session)
3. Verify: unauthenticated request gets 401, not Tenant A data

This confirms `SET LOCAL` correctly expires at transaction end.

### Background job tests

| Test | Expected |
|---|---|
| App startup seed runs | `companies`, `pms_industry_schemes`, `pe_industry_funds` populated correctly |
| Benchmark warmup completes | `system_cache` populated; no RLS error |
| `upsertMutualFundData` from bulk-metrics | `mutual_fund_data` updated; no error (BYPASSRLS role) |
| `drizzle-kit push` on deployment | Applies schema changes without RLS blocking DDL |

### Global data accessibility

| Test | Expected |
|---|---|
| Company search (`GET /api/companies`) | Returns global companies list regardless of tenant |
| MF search (`GET /api/mf/search`) | Returns fund results from global cache |
| Sector data (`GET /api/sectors`) | Returns global sector data |

---

## 12. Implementation Sequence Summary

```
Phase 7A:  withTenantContext helper + BYPASSRLS service role
Phase 7B:  Pilot RLS on notes, themes, rebalance_targets
Phase 7C:  RLS on portfolios, entities, decisions, watchlist (fix PATCH/DELETE gaps)
Phase 7D:  RLS on remaining 16 tenant tables
Phase 7E:  RLS on child tables via EXISTS chain
Phase 7F:  RLS on tenant-management tables
Phase 7G:  mutual_fund_data split + optional RLS on annotations
Phase 7H:  Remove null passthrough from assertRecordBelongsToTenant
```

---

## 13. Concerns and Open Questions

| Item | Concern | Resolution |
|---|---|---|
| `drizzle-kit push` | Schema migrations run as the main DB user. If RLS is enabled and `FORCE ROW LEVEL SECURITY` applies to the table owner, migrations may fail. | Use BYPASSRLS service role for all `drizzle-kit push` runs, or grant the app user BYPASSRLS for DDL only. |
| `bulk-metrics` (`getVisibleUserIds`) | This function uses user ID, not tenant ID, for data aggregation. It bypasses the tenant model. | Refactor to tenant-scoped aggregation in Phase 7C, or route through BYPASSRLS service role. |
| `PATCH/DELETE /api/catalysts/:id` etc. | These routes have no tenant guard — they will silently affect nothing under RLS (good security outcome, bad UX). | Add ownership checks before Phase 7D. |
| `GET /api/snapshots/:id` | No tenant guard — under RLS, cross-tenant snapshot IDs would return empty results. | Add `withTenantContext` + ownership check before Phase 7E. |
| `profiles` table | No `tenant_id`. Users can have one profile per user ID. Under multi-tenant model, should a profile be per-tenant or per-user? | Leave as per-user. Profiles are user identity, not tenant data. No RLS needed. |
| Connection pooler | If pgBouncer is added later, ensure it runs in **transaction mode**, not session mode. `SET LOCAL` depends on transaction boundaries. | Document as deployment constraint. |
| Multiple tenants per user | `resolveActiveTenantId` supports multi-tenant users via session preference. `withTenantContext` inherits the resolved ID — no additional complexity. | No change needed. |
| `audit_logs` globally readable | After RLS, tenant data is isolated, but `audit_logs` entries are not. | Acceptable — `audit_logs` records events, not business data. No sensitive business data stored there. |

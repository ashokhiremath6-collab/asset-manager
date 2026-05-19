# Multi-Tenant Phase 7A — Tenant DB Context Infrastructure

**Date:** 2026-05-19  
**Status:** Complete  
**RLS enabled:** No  
**Policies created:** None  
**BYPASSRLS role created:** No  
**UI changes:** None  
**Schema changes:** None

---

## What was done

### 1. `withTenantDbContext` helper — `server/tenantContext.ts`

A new exported function `withTenantDbContext(userId, tenantId, callback)` was added to the existing `server/tenantContext.ts` module. It is the core primitive that tenant-aware routes will use in Phase 7B+ to set PostgreSQL session context before their queries run.

A companion type alias `TenantDbTx` was also exported so callers can type the transaction handle without importing from Drizzle directly.

#### How it works

```
withTenantDbContext(userId, tenantId, callback)
  │
  ├─ 1. Input validation — throws if either arg is blank
  │
  ├─ 2. Membership check — calls getTenantMembership(userId, tenantId)
  │      Throws if user is not an active member of tenantId.
  │      tenantId is NEVER accepted from the request body.
  │
  └─ 3. Opens db.transaction() — pg.Pool hands one connection for the duration
         │
         ├─ SELECT set_config('app.active_tenant_id', tenantId, true)
         ├─ SELECT set_config('app.current_user_id',  userId,   true)
         │   (third arg = true → equivalent to SET LOCAL, scoped to transaction)
         │
         └─ callback(tx) — all tenant queries run here using the tx handle
              │
              └─ COMMIT or ROLLBACK — GUC values disappear from the connection
```

#### Why `set_config(..., true)` not `SET LOCAL`

Both are equivalent. `set_config('name', value, true)` is the PostgreSQL function form of `SET LOCAL name = value`. It is preferred here because Drizzle's `sql` template does not interpolate identifiers safely in bare `SET LOCAL` statements — parameterised values cannot appear in DDL-like statements. `set_config` accepts the value as a regular function argument, allowing safe parameterised binding with no risk of SQL injection through the tenant ID or user ID strings.

#### Why `SET LOCAL` semantics (not `SET`)

`SET` (session-scope) would persist the GUC value on the connection after it is returned to `pg.Pool`. A subsequent request picking up the same connection would inherit the previous tenant's context — a catastrophic cross-tenant data leak.

`SET LOCAL` / `set_config(..., true)` scopes the value to the **current transaction only**. When the transaction commits or rolls back, the value is cleared. The connection returns to the pool clean. This holds even if the callback throws — `db.transaction()` issues an automatic ROLLBACK in that case, which also clears the local settings.

#### Membership verification

The helper calls `getTenantMembership(userId, tenantId)` — already present in `server/tenantContext.ts` — before opening any transaction. This verifies, via the `tenant_members` table, that the user is an active member of the tenant. If not, the function throws immediately and no database transaction is opened. This prevents any code path from setting a tenant context the authenticated user does not legitimately belong to, regardless of what the caller supplies.

### 2. SQL helper functions — created directly in PostgreSQL

Two stable SQL functions were created in the `public` schema:

```sql
CREATE OR REPLACE FUNCTION current_app_tenant_id()
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT current_setting('app.active_tenant_id', true);
$$;

CREATE OR REPLACE FUNCTION current_app_user_id()
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT current_setting('app.current_user_id', true);
$$;
```

The second argument `true` on `current_setting` means: return an empty string instead of raising an error if the GUC has never been set. This is essential for graceful behaviour in contexts where the transaction wrapper has not been called (global routes, background jobs, PSQL sessions).

These functions are **not yet used in any RLS policy** — they are pre-wired helpers for Phase 7B+ where policies will reference them via `current_app_tenant_id()`.

### 3. Test script — `scripts/testTenantDbContext.ts`

A standalone TypeScript script that can be run at any time to verify the helper is working correctly:

```
npx tsx scripts/testTenantDbContext.ts
```

It uses real data from the live database and performs six independent tests:

| Test | What it proves |
|---|---|
| 1 | `app.active_tenant_id` and `app.current_user_id` are set to the correct values inside the transaction |
| 2 | Both values are empty string outside the transaction — SET LOCAL scoping confirmed, no pool leakage |
| 3 | Two sequential transactions (Ashok then Chitra) carry independent contexts — no bleed between calls |
| 4 | Membership check rejects a fake tenant ID — helper throws before opening any transaction |
| 5 | `current_app_tenant_id()` and `current_app_user_id()` SQL functions return correct values inside transaction |
| 6 | SQL helper functions return empty string outside transaction |

---

## Test results

```
=== Phase 7A — withTenantDbContext test suite ===

Test 1: Context variables are set correctly inside transaction
  PASS  app.active_tenant_id matches expected tenant inside transaction
  PASS  app.current_user_id matches expected user inside transaction

Test 2: Context variables are cleared after transaction (SET LOCAL scoping)
  PASS  app.active_tenant_id is empty string outside transaction (no leakage)
  PASS  app.current_user_id is empty string outside transaction (no leakage)

Test 3: Two sequential transactions carry independent contexts
  PASS  First transaction: correct user_id (Ashok)
  PASS  Second transaction: correct user_id (Chitra)
  PASS  User context does not bleed between transactions

Test 4: Membership check rejects invalid user/tenant combination
  PASS  Correctly rejected: user is not an active member of fake tenant

Test 5: current_app_tenant_id() and current_app_user_id() SQL functions
  PASS  current_app_tenant_id() returns correct tenant
  PASS  current_app_user_id() returns correct user

Test 6: SQL helper functions return empty string outside transaction
  PASS  current_app_tenant_id() returns '' outside transaction
  PASS  current_app_user_id() returns '' outside transaction

=== Test run complete ===
All tests PASSED.
```

12 / 12 tests passed.

---

## What was NOT done

| Item | Reason |
|---|---|
| RLS not enabled on any table | Phase 7B+; routes must be wrapped first |
| No RLS policies created | Phase 7B+; will use `current_app_tenant_id()` |
| No `FORCE ROW LEVEL SECURITY` | Not yet applicable |
| No `BYPASSRLS` role created | Phase 7A deferred; see background jobs section below |
| `assertRecordBelongsToTenant` null passthrough retained | Removed in Phase 7H only |
| `mutual_fund_data` architecture unchanged | Blocked until global/annotation split decision |
| `audit_logs` unchanged | Permanently nullable by design |
| Routes not refactored to use `withTenantDbContext` | Incremental per-table in Phase 7B–7F |
| No UI changes | None needed for Phase 7A |
| No `tenant_id` nullability changes | All 26 tables already NOT NULL from prior phase |

---

## Background jobs — documentation only (no changes)

The following background tasks will need special handling before RLS is enabled on tables they touch. No changes are made in Phase 7A.

| Task | Tables written | Required handling before RLS |
|---|---|---|
| `warmupBenchmarkCache` | `system_cache` | No RLS on `system_cache` — no change needed |
| `seedEntities` | `companies`, `entities` | No RLS on `companies`; `entities` needs per-tenant loop via `withTenantDbContext` if RLS enabled |
| `seedCompaniesFromHoldings` | `companies` | No RLS on `companies` — no change needed |
| `seedPmsIndustrySchemes` | `pms_industry_schemes` | No RLS — no change needed |
| `seedPeIndustryFunds` | `pe_industry_funds` | No RLS — no change needed |
| `upsertMutualFundData` (18 call-sites) | `mutual_fund_data` | Blocked pending table architecture decision |
| `runBulkMetricsFetch` | Reads `portfolios`, `entities` | Needs `withTenantDbContext` per visible user's tenant before Phase 7C |
| AI insight generation | `ai_insights` | Already tenant-context aware — wrap in `withTenantDbContext` before Phase 7D |
| MF decision engine | Various reads | Already tenant-context aware — wrap before Phase 7D |

When a `BYPASSRLS` service role is created (Phase 7B pre-work), startup seed jobs and market-data refresh jobs should connect using that role so they can write global reference tables regardless of RLS state.

---

## Files changed

| File | Change |
|---|---|
| `server/tenantContext.ts` | Added `withTenantDbContext`, `TenantDbTx` type, and `db`/`sql` imports |
| `scripts/testTenantDbContext.ts` | Created — 6-test pilot verification script |
| `MULTI_TENANT_PHASE_7A.md` | Created — this document |
| PostgreSQL (live DB) | Created `current_app_tenant_id()` and `current_app_user_id()` functions |

---

## Remaining work before Phase 7B

1. **Create `BYPASSRLS` service role in PostgreSQL** — needed by background jobs and `drizzle-kit push` once RLS is enforced on any table.

2. **Wrap pilot routes in `withTenantDbContext`** — Phase 7B targets `notes`, `themes`, `rebalance_targets`. All read and write handlers for these tables must use the helper before RLS is enabled on them.

3. **Enable RLS on pilot tables** — `ALTER TABLE notes ENABLE ROW LEVEL SECURITY` etc. (Phase 7B only).

4. **Create SELECT / INSERT / UPDATE / DELETE policies** for pilot tables using the templates in `POSTGRES_RLS_IMPLEMENTATION_PLAN.md` §5.1, referencing `current_app_tenant_id()`.

5. **Verify pilot tables under load** — confirm no blank-data regressions, then proceed to Phase 7C.

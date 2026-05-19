# Multi-Tenant Phase 6B-6 — Catalysts / Triggers / Peers / Audit-Events Write-Path Hardening

**Date:** 2026-05-19  
**Scope:** Fix the four remaining write-path gaps identified in TENANT_ID_NOT_NULL_READINESS_AUDIT.md.  
**Approach:** Code-only changes — no schema migration, no RLS, no UI changes.

---

## Files Changed

| File | Change |
|---|---|
| `server/routes.ts` | 4 routes hardened — no other files changed |

No storage interface or schema changes were required. All four `InsertXxx` types already accepted `tenantId` as an optional field. The fix was entirely at the route layer.

---

## 1. Routes Changed

### `POST /api/companies/:id/catalysts`

| | Before | After |
|---|---|---|
| **Auth** | No guard — open to any caller | `resolveActiveTenantId` (401/403 for unauthed/no-membership) |
| **Role** | None — any user could create catalysts | `checkTenantRole("analyst")` — viewer gets 403 |
| **Body tenantId** | Passed through via `...req.body` | Stripped: `{ tenantId: _t, tenant_id: _t2, ...body }` |
| **tenantId on row** | Not stamped — column stayed NULL | Stamped with server-resolved `tenantId` |
| **Company record** | Global (unchanged) | Global (unchanged) — only the catalyst row is tenant-owned |
| **Response shape** | Created `Catalyst` object | ✅ Same — created `Catalyst` object |

**New access model:**
```
resolveActiveTenantId → checkTenantRole("analyst")
→ strip body tenantId → createCatalyst({ ...body, companyId, userId, tenantId })
```

---

### `POST /api/companies/:id/triggers`

| | Before | After |
|---|---|---|
| **Auth** | No guard | `resolveActiveTenantId` |
| **Role** | None | `checkTenantRole("analyst")` |
| **Body tenantId** | Passed through via `...req.body` | Stripped |
| **tenantId on row** | Not stamped | Stamped server-side |
| **Company record** | Global (unchanged) | Global (unchanged) |
| **Response shape** | Created `Trigger` object | ✅ Same |

---

### `POST /api/companies/:id/peers`

| | Before | After |
|---|---|---|
| **Auth** | No guard — fully open | `resolveActiveTenantId` |
| **Role** | None | `checkTenantRole("analyst")` |
| **Body tenantId** | Not in body (destructured explicitly as `{ peerName, peerTicker }`) | Not applicable — destructure unchanged, `tenantId` from body never reached `createPeer` |
| **tenantId on row** | Not passed to `createPeer` | Passed: `createPeer({ companyId, peerName, peerTicker, tenantId })` |
| **Yahoo Finance resolve** | Unchanged — runs between auth check and create | ✅ Unchanged |
| **Company record** | Global (unchanged) | Global (unchanged) — peer row is tenant-owned, parent company is not |
| **Response shape** | Created `Peer` object | ✅ Same |

**Note on body stripping:** The peers route does not use `...req.body` spread — it only reads `peerName` and `peerTicker` explicitly. A client-supplied `tenantId` in the body was never forwarded to the database before this fix; the new fix adds the server-resolved `tenantId` directly to the create call.

---

### `POST /api/audit-events`

| | Before | After |
|---|---|---|
| **Auth** | `getUserId(req)` — relied on non-empty userId only | `resolveActiveTenantId` (401 if unauthenticated, 403 if no tenant membership) |
| **Role** | None | None — intentionally no role check (see note below) |
| **Body tenantId** | Passed through via `...req.body` | Stripped: `{ tenantId: _t, tenant_id: _t2, ...body }` |
| **tenantId on row** | Not stamped | Stamped with server-resolved `tenantId` |
| **Response shape** | Created `AuditEvent` object | ✅ Same |

**Why no role check on `POST /api/audit-events`:**  
This route allows any authenticated tenant member (including viewers) to log client-side audit events (e.g., page views, user actions) to the shared audit trail. Restricting it to `analyst` would prevent viewer-role members from being tracked in the audit log, which would degrade audit completeness. The `resolveActiveTenantId` guard ensures: (a) the user is authenticated, (b) the user belongs to an active tenant, and (c) the row is stamped with the correct tenant. Any unauthenticated caller already receives `401`.

**Internal callers (goals, rebalance, other route handlers) that call `storage.createAuditEvent(...)` directly bypass this route entirely** — they pass `tenantId` explicitly in their own calls and are unaffected by this change.

---

## 2. Security Checks

### Catalysts, triggers, and peers are created with `tenant_id` ✅

Confirmed by code review — all three routes now pass server-resolved `tenantId` to the storage create call. Client-supplied `tenantId`/`tenant_id` fields are stripped before any create call for catalysts and triggers (using `{ tenantId: _t, tenant_id: _t2, ...body }` destructuring). For peers, the explicit `{ peerName, peerTicker }` destructure already prevented any body field injection — the new code passes `tenantId` explicitly.

### Audit-events are created with `tenant_id` ✅

`POST /api/audit-events` now stamps `tenantId` on every row created via the direct API route. Internal `storage.createAuditEvent(...)` calls throughout routes.ts already pass `tenantId` explicitly (confirmed in Phase 6B-5). Both paths now consistently stamp `tenant_id`.

### Client-supplied `tenantId`/`tenant_id` is ignored ✅

- **Catalysts:** `{ tenantId: _t, tenant_id: _t2, ...body }` — both camelCase and snake_case discarded
- **Triggers:** Same pattern
- **Peers:** Body is destructured as `{ peerName, peerTicker }` only — no other field reaches the DB
- **Audit-events:** `{ tenantId: _t, tenant_id: _t2, ...body }` — both variants stripped

### Viewer cannot create catalysts / triggers / peers ✅

`checkTenantRole(req, res, tenantId, "analyst")` on all three routes returns `403 Requires analyst role or higher` for viewer-role members.

### Viewer can still create audit-events (intentional) ✅

`POST /api/audit-events` has no role check — this is by design. See §1 above.

### Existing Default Workspace behavior still works ✅

`resolveActiveTenantId` returns a valid `tenantId` for Default Workspace users (the auto-provisioned tenant). No regressions for single-user mode.

### App starts cleanly ✅

No TypeScript errors. Server reached "fully initialized and ready" on restart.

---

## 3. NOT NULL Readiness Update

### Null row counts after Phase 6B-6

| Table | Total Rows | Null tenant_id |
|---|---:|---:|
| `catalysts` | 0 | 0 |
| `triggers` | 0 | 0 |
| `peers` | 15 | 0 |
| `audit_events` | 0 | 0 |

All 4 tables remain at 0 null `tenant_id` rows.

### All 28 tables — updated readiness

| Table | NOT NULL Safe? | Change in 6B-6 |
|---|---|---|
| `portfolios` | ✅ | No change |
| `entities` | ✅ | No change |
| `watchlist` | ✅ | No change |
| `themes` | ✅ | No change |
| `goals` | ✅ | No change |
| `rebalance_targets` | ✅ | No change |
| `notes` | ✅ | No change |
| `decisions` | ✅ | No change |
| `debt_funds` | ✅ | No change |
| `fixed_income_holdings` | ✅ | No change |
| `insurance_policies` | ✅ | No change |
| `manual_portfolios` | ✅ | No change |
| `private_investments` | ✅ | No change |
| `private_equity_funds` | ✅ | No change |
| `simulation_portfolios` | ✅ | No change |
| `mf_performance_trackers` | ✅ | No change |
| `mf_portfolio_snapshots` | ✅ | No change |
| `researched_equities` | ✅ | No change |
| `ai_insights` | ✅ | No change |
| `tenant_invitations` | ✅ | No change |
| `tenant_members` | ✅ | No change |
| `tenant_settings` | ✅ | No change |
| `catalysts` | **✅ — cleared** | Phase 6B-6 fixed |
| `triggers` | **✅ — cleared** | Phase 6B-6 fixed |
| `peers` | **✅ — cleared** | Phase 6B-6 fixed |
| `audit_events` | **✅ — cleared** | Phase 6B-6 fixed |
| `mutual_fund_data` | ⚠️ Keep nullable | Hybrid global-cache (deferred to Phase 7) |
| `audit_logs` | ⚠️ Keep nullable permanently | `onDelete: "set null"` — designed to survive tenant deletion |

**26 of 28 tables are now cleared for NOT NULL.** The two remaining tables (`mutual_fund_data`, `audit_logs`) are intentionally nullable and documented below.

### Remaining intentionally-nullable tables

**`mutual_fund_data`**  
Global reference cache table. `upsertMutualFundData` is called from background bulk-metrics jobs and the unguarded `POST /api/mf/research-add` route — neither carries tenant context. This table functions as both a shared cache and an optional per-tenant annotation layer. Making it NOT NULL requires either (a) removing `tenantId` from the schema entirely or (b) splitting it into a global cache table and a tenant-specific overlay. Deferred to Phase 7.

**`audit_logs`**  
Schema defines `tenantId` with `.references(() => tenants.id, { onDelete: "set null" })`. This is deliberate: audit log entries must survive tenant deletion. This column should never be NOT NULL.

---

## 4. Confirmations

| Item | Status |
|---|---|
| RLS was not enabled | ✅ Confirmed |
| `tenant_id` remains nullable on all tables | ✅ Confirmed — no schema changes |
| `assertRecordBelongsToTenant` null passthrough unchanged | ✅ Confirmed |
| No UI changes made | ✅ Confirmed |
| No existing business data deleted or modified | ✅ Confirmed |
| bulk-metrics not refactored | ✅ Confirmed |

---

## 5. Remaining Blockers Before `tenant_id NOT NULL` Migration

Only two tables now need non-default decisions before their migration step can run:

| Table | Blocker | Recommended action |
|---|---|---|
| `mutual_fund_data` | Background upserts lack tenant context; `POST /api/mf/research-add` unguarded | Phase 7 design decision: global cache vs. tenant overlay split |
| `audit_logs` | Intentionally nullable by design (onDelete: "set null") | Never make NOT NULL |

The 26 cleared tables can be migrated in a single `ALTER TABLE ... SET NOT NULL` batch. There are no current-row violations on any of them.

---

## 6. Remaining Blockers Before PostgreSQL RLS

Unchanged from TENANT_ID_NOT_NULL_READINESS_AUDIT.md — Phase 6B-6 does not change RLS readiness:

1. No `SET app.active_tenant_id` session variable mechanism exists
2. Background jobs lack tenant context
3. 28 RLS policies not yet written
4. Global reference tables need policy design and exemptions
5. `mutual_fund_data` hybrid architecture needs resolution

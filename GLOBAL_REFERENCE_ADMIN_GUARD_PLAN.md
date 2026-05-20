# Global Reference Admin-Guard Implementation Plan

**Date:** 2026-05-20
**Status:** PLAN — no code changes
**Scope:** Add system-admin protection to write routes on public/global reference data
**Out of scope:** Read access (must remain open to all authenticated users), tenant-owned data routes, RLS work

---

## Guiding Product Rules

1. **Public/global data reads are universal.** Any authenticated user (and in many cases unauthenticated callers, where market data is genuinely public) can read companies, NAVs, benchmarks, public ratios, earnings data, market data, fund manager history, and PMS industry schemes.
2. **Public/global data writes are admin-only.** Only a single class of "system admin" user may create/update/delete shared reference records.
3. **Tenant-owned data is unaffected by this plan.** Routes touching portfolios, holdings, notes, watchlists, decisions, private investments, uploaded files, tenant annotations, etc. follow the tenant-role model (`resolveActiveTenantId` + `checkTenantRole`) and are tracked separately.

---

## 1. All Global / Reference Write Routes

Mapped from the schema and route audit. A route is "global" if it writes to a
table with **no `tenant_id` column**, or writes only to columns that are
shared across all tenants.

| # | Route | Table | Operation |
|---|---|---|---|
| G1 | `POST /api/companies` | `companies` | Create global company |
| G2 | `PATCH /api/companies/:id` | `companies` | Update global company |
| G3 | `POST /api/companies/auto-resolve-tickers` | `companies` | Bulk ticker resolution (writes ticker/exchange fields) |
| G4 | `POST /api/companies/:id/resolve-ticker` | `companies` | Single ticker resolution |
| G5 | `POST /api/entity-aliases` | `entity_aliases` | Create alias for canonical entity (no `tenant_id`) |
| G6 | `POST /api/pms-industry-schemes` | `pms_industry_schemes` | Create PMS scheme reference (no `tenant_id`) |
| G7 | `POST /api/pms-industry-schemes/bulk` | `pms_industry_schemes` | Bulk-create PMS schemes |
| G8 | `PATCH /api/pms-industry-schemes/:id` | `pms_industry_schemes` | Update PMS scheme reference |
| G9 | `DELETE /api/pms-industry-schemes/:id` | `pms_industry_schemes` | Delete PMS scheme reference (currently over-restricted as TENANT) |
| G10 | `POST /api/mf-manager-history` | `mf_manager_history` | Append fund manager history (no `tenant_id`) |
| G11 | `DELETE /api/mf-manager-history/:id` | `mf_manager_history` | Delete fund manager history |

**Verified table-level tenancy** (read from `shared/schema.ts`):

| Table | Has `tenant_id`? | Verdict |
|---|---|---|
| `companies` | NO | Global |
| `entity_aliases` | NO | Global |
| `pms_industry_schemes` | NO | Global |
| `mf_manager_history` | NO | Global |
| `mutual_fund_data` | YES | Tenant-owned (handled separately) |
| `researched_equities` | YES | Tenant-owned (handled separately) |
| `debt_funds` | YES | Tenant-owned (handled separately) |

---

## 2. Current Auth Status of Each Global Write Route

| # | Route | Current guard | Gap |
|---|---|---|---|
| G1 | `POST /api/companies` | None (OPEN) | No auth at all |
| G2 | `PATCH /api/companies/:id` | `req.isAuthenticated()` (SESSION) | Any logged-in user can mutate global company rows |
| G3 | `POST /api/companies/auto-resolve-tickers` | None (OPEN) | No auth at all |
| G4 | `POST /api/companies/:id/resolve-ticker` | None (OPEN) | No auth at all |
| G5 | `POST /api/entity-aliases` | None (OPEN) | No auth at all |
| G6 | `POST /api/pms-industry-schemes` | None (OPEN) | No auth at all |
| G7 | `POST /api/pms-industry-schemes/bulk` | None (OPEN) | No auth at all |
| G8 | `PATCH /api/pms-industry-schemes/:id` | `req.isAuthenticated()` (SESSION) | Any logged-in user can mutate global scheme rows |
| G9 | `DELETE /api/pms-industry-schemes/:id` | `resolveActiveTenantId` (TENANT) | **Over-restricted** — table has no `tenant_id`; nonsensical check |
| G10 | `POST /api/mf-manager-history` | `req.isAuthenticated()` (SESSION) | Any logged-in user can append global manager history |
| G11 | `DELETE /api/mf-manager-history/:id` | `req.isAuthenticated()` (SESSION) | Any logged-in user can delete global manager history |

**Summary:** 6 OPEN, 4 SESSION, 1 mis-classified as TENANT. **Zero correctly protected.**

---

## 3. Recommended Role Model

The system already has two role concepts in the codebase. Both should be
preserved; one new concept (system admin) needs to be formalised.

### Existing roles

| Role | Where | Used for |
|---|---|---|
| **System admin** | Currently a hardcoded `ADMIN_USER_ID` constant in `server/routes.ts:374` | Admin user management (`/api/admin/users/*`) |
| **Tenant owner** | `tenant_members.role = "owner"` | Full control of a tenant |
| **Tenant admin** | `tenant_members.role = "admin"` | Manage a tenant's members and settings |
| **Tenant analyst** | `tenant_members.role = "analyst"` | Read + write tenant-owned data |
| **Tenant viewer** | `tenant_members.role = "viewer"` | Read tenant-owned data only |

The existing `TenantRole` hierarchy lives in `server/tenantContext.ts`:
```typescript
type TenantRole = "owner" | "admin" | "analyst" | "viewer";
const ROLE_HIERARCHY = ["viewer", "analyst", "admin", "owner"];
```

### Recommended additions

| Role | Scope | Storage | Purpose |
|---|---|---|---|
| **System admin** (formalise) | Application-wide | `users.is_system_admin BOOLEAN` (new column) | Modify global reference data; manage all users |

**Decision: keep tenant roles and system-admin role as orthogonal concepts.**

- A user *can* be a system admin without belonging to any tenant.
- A user *can* be a tenant owner without being a system admin.
- The single owner today (Ashok) will be both.

Rejected alternatives:
- Reusing `tenant_members.role = "owner"` as system admin — couples global authority to tenant membership and breaks once a user has multiple tenants with different roles.
- Adding `system_admin` to the `TenantRole` enum — system admin is not a tenant role; it has no tenant context.

---

## 4. Which Role Modifies Global Reference Data

**Only system admin.** Specifically:

| Role | May modify global reference data? |
|---|---|
| System admin | YES |
| Tenant owner | NO |
| Tenant admin | NO |
| Tenant analyst | NO |
| Tenant viewer | NO |
| Authenticated non-member | NO |
| Anonymous | NO |

Rationale: global reference data (companies, PMS schemes, fund manager
history, entity aliases) is *shared infrastructure*. A tenant owner has full
control inside their own tenant boundary, but should not be able to silently
rewrite a company's sector classification that other tenants depend on.

---

## 5. Guard Design

### Proposed signature

```typescript
// server/adminGuard.ts (new file)
import type { Request, Response, NextFunction } from "express";
import { storage } from "./storage";

export async function requireSystemAdmin(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!req.isAuthenticated()) {
    res.status(401).json({ message: "Unauthorized" });
    return;
  }
  const userId = (req.user as { id: string })?.id;
  const user = await storage.getUser(userId);
  if (!user?.isSystemAdmin) {
    res.status(403).json({ message: "System admin access required" });
    return;
  }
  next();
}

// Optional inline variant for handlers that already use early-return style:
export async function checkSystemAdmin(req: Request, res: Response): Promise<boolean> {
  if (!req.isAuthenticated()) { res.status(401).json({ message: "Unauthorized" }); return false; }
  const user = await storage.getUser((req.user as { id: string })?.id);
  if (!user?.isSystemAdmin) { res.status(403).json({ message: "System admin access required" }); return false; }
  return true;
}
```

### Behaviour matrix

| Caller | Result |
|---|---|
| Anonymous | 401 |
| Authenticated, `is_system_admin = false` | 403 |
| Authenticated, `is_system_admin = true` | passes through |

### Status code conventions

- 401 means "log in"
- 403 means "you are logged in but lack the role"
- We do NOT return 404 here. Unlike tenant-record ownership (where 404 protects record existence from cross-tenant probing), the existence of global routes is already public.

### Replaces the existing hardcoded admin guard

The current `requireAdmin` (routes.ts:375) hardcodes
`ADMIN_USER_ID = "c06e9493-9ccd-4578-aa88-276bed0fa12c"`. After this plan
lands:

- Migrate the 3 existing admin user-management routes (`/api/admin/users`,
  `/api/admin/users/:id/reset-password`, `/api/admin/users/:id`) to the new
  `requireSystemAdmin`.
- Delete the local `ADMIN_USER_ID` constant and the inner `requireAdmin`
  closure.
- Single source of truth for admin authority is now `users.is_system_admin`.

---

## 6. Where Admin Status Should Be Stored

### Proposal

Add a single boolean column to the `users` table:

```typescript
// shared/schema.ts
export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(),
  password: text("password").notNull(),
  isSystemAdmin: boolean("is_system_admin").notNull().default(false),
});
```

### Why a column on `users` (not a separate table)

| Option | Pros | Cons |
|---|---|---|
| **`users.is_system_admin BOOLEAN`** (recommended) | Simple. One source of truth. Easy join-free check. Migration is one `ALTER TABLE`. | Single bit per user — but that's all we need today. |
| Separate `system_admins` table | Could store grant metadata (when, by whom). | Extra join on every guarded request. Overkill for a binary attribute. |
| `users.role` enum (`user`/`admin`) | Familiar pattern. | Couples to a one-axis role model and limits future expansion. We already have a separate tenant-role axis. |
| Env-var allow-list (`ADMIN_USER_IDS`) | No DB migration. | Re-deploy required for every change. Brittle in a multi-tenant future. |

### Backfill

After the migration:
```sql
UPDATE users SET is_system_admin = true WHERE id = 'c06e9493-9ccd-4578-aa88-276bed0fa12c';
```
This preserves the current hardcoded admin (Ashok) without any change in behaviour.

### Future hardening (out of scope for phase 1)

- `system_admin_grants` audit table (granted_by, granted_at, revoked_at).
- 2FA enforcement when `is_system_admin = true`.
- Step-up auth (require recent password re-entry) for destructive global writes.

---

## 7. Exact Routes That Should Receive the Guard

### Replace existing guard with `requireSystemAdmin`

| Route | File:Line | Current | Action |
|---|---|---|---|
| `GET /api/admin/users` | routes.ts:383 | inline `requireAdmin` | Replace with `requireSystemAdmin` |
| `POST /api/admin/users/:id/reset-password` | routes.ts:388 | inline `requireAdmin` | Replace with `requireSystemAdmin` |
| `DELETE /api/admin/users/:id` | routes.ts:401 | inline `requireAdmin` | Replace with `requireSystemAdmin` |

### Add `requireSystemAdmin` (currently OPEN)

| # | Route | File:Line | Notes |
|---|---|---|---|
| G1 | `POST /api/companies` | routes.ts:2051 | |
| G3 | `POST /api/companies/auto-resolve-tickers` | routes.ts:1970 | High-volume bulk operation — admin only |
| G4 | `POST /api/companies/:id/resolve-ticker` | routes.ts:2029 | |
| G5 | `POST /api/entity-aliases` | routes.ts:802 | |
| G6 | `POST /api/pms-industry-schemes` | routes.ts:6043 | |
| G7 | `POST /api/pms-industry-schemes/bulk` | routes.ts:6651 | |

### Upgrade SESSION → `requireSystemAdmin`

| # | Route | File:Line | Currently |
|---|---|---|---|
| G2 | `PATCH /api/companies/:id` | routes.ts:2059 | `req.isAuthenticated()` |
| G8 | `PATCH /api/pms-industry-schemes/:id` | routes.ts:6064 | `req.isAuthenticated()` |
| G10 | `POST /api/mf-manager-history` | routes.ts:4196 | `req.isAuthenticated()` |
| G11 | `DELETE /api/mf-manager-history/:id` | routes.ts:4216 | `req.isAuthenticated()` |

### Downgrade misclassified TENANT → `requireSystemAdmin`

| # | Route | File:Line | Currently | Why |
|---|---|---|---|---|
| G9 | `DELETE /api/pms-industry-schemes/:id` | routes.ts:6089 | TENANT | `pms_industry_schemes` has no `tenant_id`; tenant check is nonsensical |

### Internal callers (must NOT be affected)

The following code paths call `storage.updateCompany(...)` and
`storage.createCompany(...)` directly from server code — they do not go
through HTTP routes and remain unaffected:

| Caller | Purpose |
|---|---|
| Ticker resolution (`server/tickerResolver.ts`) | Backfills `ticker`, `exchange`, `sector` on global companies |
| Sector enrichment (Yahoo Finance/Screener) | Updates sector/industry fields |
| CAS import processing | Creates global company records for newly-seen instruments |
| Seed scripts (`server/seed*.ts`) | Populate baseline reference data on startup |

This is by design: server-internal enrichment continues to write to global
tables. Only direct HTTP write paths require admin authority.

---

## 8. Confirming Public Read Access Is Preserved

This plan touches **only the write routes listed in §7**. No read route
gains any new guard.

### Read routes that remain accessible to all authenticated users

| Route | Returns | Currently |
|---|---|---|
| `GET /api/companies` | Global company list (filterable) | TENANT scope on `?byPortfolio` only |
| `GET /api/companies/:id` | Single company | OPEN — stays OPEN |
| `GET /api/companies/:id/metrics` | Yahoo Finance live metrics | OPEN — stays OPEN |
| `GET /api/companies/:id/news` | Google News feed | OPEN — stays OPEN |
| `GET /api/companies/:id/screener` | Screener.in scrape | OPEN — stays OPEN |
| `GET /api/companies/:id/screener-peers` | Peer suggestions | OPEN — stays OPEN |
| `GET /api/companies/bulk-metrics` | Bulk Yahoo metrics | OPEN — stays OPEN |
| `GET /api/pms-industry-schemes` | Global PMS scheme list | OPEN — stays OPEN |
| `GET /api/sectors` | Sector list | OPEN — stays OPEN |
| `GET /api/search/securities` | Yahoo security search | OPEN — stays OPEN |
| `GET /api/mf-data/*` | MF NAV history, benchmarks, top-ranked | OPEN — stays OPEN |
| `GET /api/fx-rates` | FX rate lookup | OPEN — stays OPEN |
| `GET /api/snapshots/:id` and `/holdings`, `/performance` | Snapshot detail | OPEN — stays OPEN |
| `GET /api/companies/:id/peer-comps` | Peer comparison table | OPEN — stays OPEN |
| `GET /api/themes/:id/financials` | Theme financials | OPEN — stays OPEN |
| `GET /api/portfolios/:id/real-irr` | XIRR analytics | OPEN — stays OPEN |

**Confirmation:** zero read routes are touched by this plan. Public market data, NAVs, benchmarks, public ratios, public earnings, sector data, and PMS scheme reference data remain readable as before.

---

## 9. Phased Implementation Plan

### Phase A — Foundation (one PR, ~30 min)

**Goal:** Make admin authority a first-class concept in the schema and code.

| Step | File | Action |
|---|---|---|
| A1 | `shared/schema.ts` | Add `isSystemAdmin: boolean("is_system_admin").notNull().default(false)` to `users` table |
| A2 | (runtime) | `npm run db:push` auto-applies the new column |
| A3 | (one-off SQL) | `UPDATE users SET is_system_admin = true WHERE id = '<ashok-uuid>'` — keep the current admin's behaviour identical |
| A4 | `server/adminGuard.ts` (new file) | Implement `requireSystemAdmin` middleware + `checkSystemAdmin` inline helper |
| A5 | `server/routes.ts:374-381` | Replace the local `requireAdmin` closure with the imported `requireSystemAdmin` for the 3 `/api/admin/users/*` routes |
| A6 | Manual smoke test | (a) Ashok session can still hit `/api/admin/users` (200); (b) any other logged-in user gets 403; (c) logged-out caller gets 401 |

**Acceptance:** existing admin functionality unchanged, but driven by a DB flag instead of a hardcoded UUID.

### Phase B — Apply guard to OPEN global write routes (one PR, ~30 min)

**Goal:** Close the 6 fully-open global write routes.

| Step | Route |
|---|---|
| B1 | `POST /api/companies` |
| B2 | `POST /api/companies/auto-resolve-tickers` |
| B3 | `POST /api/companies/:id/resolve-ticker` |
| B4 | `POST /api/entity-aliases` |
| B5 | `POST /api/pms-industry-schemes` |
| B6 | `POST /api/pms-industry-schemes/bulk` |

Each handler gets a one-line guard:
```typescript
if (!await checkSystemAdmin(req, res)) return;
```

**Acceptance:** unauthenticated caller → 401; non-admin logged-in user → 403; admin → existing behaviour.

### Phase C — Upgrade SESSION-guarded global writes (one PR, ~15 min)

| Step | Route | Currently | Change |
|---|---|---|---|
| C1 | `PATCH /api/companies/:id` | `req.isAuthenticated()` | Replace with `checkSystemAdmin` |
| C2 | `PATCH /api/pms-industry-schemes/:id` | `req.isAuthenticated()` | Replace |
| C3 | `POST /api/mf-manager-history` | `req.isAuthenticated()` | Replace |
| C4 | `DELETE /api/mf-manager-history/:id` | `req.isAuthenticated()` | Replace + add ownership-by-existence pre-check (404 if id not found) |

**Acceptance:** any previously-authenticated non-admin caller now gets 403 on these routes.

### Phase D — Fix the misclassified DELETE (one PR, ~10 min)

| Step | Route | Currently | Change |
|---|---|---|---|
| D1 | `DELETE /api/pms-industry-schemes/:id` | TENANT | Replace tenant resolution with `checkSystemAdmin` |

**Acceptance:** route no longer requires a tenant context for a global table; admin can delete schemes; non-admin gets 403.

### Phase E — Documentation + verification

| Step | Action |
|---|---|
| E1 | Update `MULTI_TENANT_SECURITY_STATUS_REPORT.md` and `POST_OPEN_WRITE_FIX_SECURITY_STATUS.md` to mark all 11 global routes as ADMIN-protected |
| E2 | Add a `GLOBAL_ADMIN_GUARD_FIX.md` summary modeled on `OPEN_WRITE_ROUTES_SECURITY_FIX.md` |
| E3 | Add a small section in `replit.md` under "Authentication & Multi-User" describing the system-admin model |
| E4 | (Optional) Add an integration test script `scripts/testGlobalAdminGuard.ts` that sweeps all 11 routes with anonymous, non-admin, and admin sessions and asserts 401/403/2xx respectively |

### Total estimated effort

| Phase | Time |
|---|---|
| A | 30 min |
| B | 30 min |
| C | 15 min |
| D | 10 min |
| E | 30 min |
| **Total** | **~2 hours** |

---

## What This Plan Does NOT Do

To prevent scope creep, the following are explicitly **out of scope** and tracked elsewhere:

| Item | Tracked in |
|---|---|
| Tenant-owned write route fixes (18 routes) | `POST_OPEN_WRITE_FIX_SECURITY_STATUS.md` §2b |
| Adding `tenant_id` to `equity_holdings` / `snapshots` | `MULTI_TENANT_SECURITY_STATUS_REPORT.md` R-06 |
| FORCE RLS + low-privilege DB role | `MULTI_TENANT_SECURITY_STATUS_REPORT.md` R-01, R-08 |
| Rate limiting | Backlog #10 |
| Audit logging for admin writes | Phase E4 optional + future work |
| 2FA / step-up auth for admins | Future hardening |
| Frontend UI to grant/revoke admin | Future hardening (Phase A only adds the DB flag and backend guard) |

---

## Verification Checklist (per phase)

| Check | A | B | C | D |
|---|---|---|---|---|
| App starts cleanly | ✓ | ✓ | ✓ | ✓ |
| `npm run db:push` reports schema change | ✓ | — | — | — |
| RLS policy re-application on startup unchanged | ✓ | ✓ | ✓ | ✓ |
| Ashok session still reaches admin routes (200) | ✓ | ✓ | ✓ | ✓ |
| Anonymous → 401 on all guarded routes | — | ✓ | ✓ | ✓ |
| Non-admin authenticated → 403 on all guarded routes | — | ✓ | ✓ | ✓ |
| Read routes for global data still 200 anonymously | ✓ | ✓ | ✓ | ✓ |
| Server-internal storage calls (ticker resolver, CAS import) unaffected | ✓ | ✓ | ✓ | ✓ |

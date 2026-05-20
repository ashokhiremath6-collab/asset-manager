# Post-Admin-Guard Security & Launch-Readiness Checkpoint

**Date:** 2026-05-20
**After:** Global Reference Admin Guard Phases A + B
**Scope:** Status only. No code changes in this document.

---

## TL;DR

| Audience | Verdict |
|---|---|
| **Private internal use (Ashok + 3 trusted users today)** | ✅ Acceptable. Global reference data is protected; tenant data is isolated by `resolveActiveTenantId` + RLS on the 7 hottest tables. |
| **Invite-only beta with non-trusted users** | ⚠️ NOT YET. Several tenant-owned write/import routes still rely on `getUserId(req)` alone (no tenant role check) and a few have no explicit auth at all. RLS coverage is only 7/30+ tables. UI does not hide admin-only controls from non-admin users. |
| **Public launch** | ❌ Not in scope of this checkpoint. |

---

## 1. What Is Now Secure Enough for Private Internal Use

### Authentication
- Username/password with `passport-local`, `crypto.scrypt` password hashing.
- Sessions persisted to PostgreSQL via `connect-pg-simple` (`session` table).
- All 4 current users have real, hashed credentials. No demo/seed users.

### System administrator authority (Phases A + B)
- DB-backed `users.is_system_admin` flag (Phase A). Only Ashok = `true`; the other 3 users = `false`.
- `requireSystemAdmin` middleware and `checkSystemAdmin` inline helper (`server/adminGuard.ts`) read from the DB on every request — no hardcoded UUID anywhere in the live auth path.
- 3 admin user-management routes guarded (Phase A): list users, reset password, delete user. The DELETE handler now refuses to delete *any* system admin (not just one specific UUID).
- 12 global/reference write routes guarded (Phase B). Anonymous probes confirmed all 12 return `401`; non-admin logged-in users will receive `403 System admin access required`.

### Tenant data isolation (existing, pre-checkpoint)
- All tenant-aware routes resolve the active tenant via `resolveActiveTenantId(req, res)` and verify role via `checkTenantRole(...)`.
- 7 hot tables have full RLS policies (`rebalance_targets`, `goals`, `watchlist`, `notes`, `decisions`, `triggers`, `catalysts`) — 4 policies each: SELECT, INSERT, UPDATE, DELETE, scoped to `current_setting('app.tenant_id')`.
- RLS policies are re-applied on every server start via `scripts/applyRlsPolicies.ts`.

### Reference data integrity
- PMS scheme writes (POST, PATCH, bulk POST) and DELETE are now admin-only. Validation (`validatePmsData`) still runs and rejects mathematically inconsistent rows.
- Company create / update / ticker resolve / sector enrichment via HTTP are admin-only. Server-internal callers (CAS import, seed scripts, background jobs) bypass HTTP and still work.
- Entity-alias create/delete is admin-only.
- MF manager history create/delete is admin-only.

### Verification scripts that exist today
- `scripts/verifySystemAdminGuard.ts` — confirms schema + Ashok flag + no other admins. 4/4 OK.
- `scripts/verifyPhaseBGuards.sh` — anonymous HTTP probes 12 Phase-B + 3 Phase-A routes. 15/15 OK.

---

## 2. What Remains Unsafe for Invite-Only Beta

### A. Tenant-owned write/import routes still relying on `getUserId(req)` only
These routes throw on no session, but do **not** validate the active tenant context or the user's role within it. A user belonging to multiple tenants could potentially write into the wrong tenant if the client header is missing/wrong, depending on how `getUserId` resolves scope.

Examples:
- `POST /api/snapshots/upload-wealth-register`, `POST /api/mutual-funds/bulk-import`
- `POST /api/private-investments/import-excel`, `POST /api/private-investments/bulk-create`
- `POST /api/private-equity/import`, `POST /api/private-equity/bulk-create`
- `POST /api/cas/parse`, `DELETE /api/cas/imports`
- `POST /api/debt-funds/import-screenshot`, `POST /api/debt-funds/:id/populate`
- `POST /api/fixed-income/enrich`
- `POST /api/manual-portfolios/:id/transactions`, `DELETE …/transactions/:txId`, `DELETE …/positions/:key`
- `POST /api/companies/:id/mf-data`, `…/mf-auto-populate`, `…/mf-link-scheme`, `…/mf-purchase-date`
- `POST /api/mf/research-add`
- `POST /api/pms-churn`, `DELETE /api/pms-churn/:id`
- `POST /api/themes/:id/companies`, `POST /api/themes/:id/sources`, `POST /api/themes/generate`
- `POST /api/groups`, `POST /api/groups/:id/members`, `DELETE /api/groups/:id/members/:userId`, `DELETE /api/groups/:id`

### B. RLS coverage is partial
Only 7 of 30+ tenant-aware tables have RLS enforced at the database level. The other tables (portfolios, holdings, snapshots, dossiers, PE/PMS holdings, debt funds, insurance, fixed income, manual portfolios, themes, MF research, audit logs, …) rely solely on application-layer tenant checks. A future code bug that forgets to call `resolveActiveTenantId` would cross-leak data on those tables.

Also: no `FORCE ROW LEVEL SECURITY`, and no separate `BYPASSRLS` role for server-internal jobs.

### C. Analytical POST routes that hit external APIs without authentication
- `POST /api/mf-decision-engine/top-market` — long-running (5-minute timeout), expensive, no auth detected at top of handler. Risk: anyone can trigger heavy market analysis.
- `POST /api/mf/suggest-peers`, `POST /api/mf/compare`, `POST /api/bridge/compare` — same pattern, lighter load.

### D. Authentication primitives need hardening
- `/api/register` is open by design but has no rate limiting, no email verification, no captcha — a beta invite gate should be added (e.g. invite-code requirement).
- `/api/login` has no rate-limiting/lockout against credential stuffing.
- Session cookie security flags (`secure`, `sameSite`, `httpOnly`) need explicit audit before exposing outside Replit dev domains.
- No audit log entry on failed login attempts.

### E. UI/UX still exposes admin-only actions to non-admins
The 12 Phase-B routes will return `403` if a non-admin clicks them, but the UI does not hide those buttons/forms. Non-admin users will see error toasts on actions they cannot perform. See §6.

### F. Tenant invitation acceptance flow
`tenant_invitations` table exists, but the acceptance/redemption flow has not been re-audited against the new admin model. Worth confirming that a malicious invitation cannot escalate to system-admin.

### G. Misc
- `scripts/backfillDefaultTenant.ts` still hardcodes the old admin UUID (`ROUTES_ADMIN_UUID`). Not used at runtime — only for the one-shot tenant-ownership backfill — but worth updating to query `users.is_system_admin` instead.
- No CSP / `helmet` headers configured for the Express app (verify before any external exposure).
- No structured request logging or anomaly detection on admin routes.

---

## 3. Public/Global Data Reads Intentionally Preserved (UNCHANGED)

These remain accessible to all logged-in users by product design ("All users should continue to access public-domain/global market/reference data"):

| Route | Purpose |
|---|---|
| `GET /api/companies`, `GET /api/companies/:id` | Global company catalog |
| `GET /api/companies/:id/metrics`, `/news`, `/screener`, `/screener-peers` | Live market data, news, Screener.in supplements |
| `GET /api/companies/bulk-metrics` | Batched live metrics |
| `GET /api/companies/:id/mf-performance`, `/mf-manager-history` | MF manager history reads |
| `GET /api/pms-industry-schemes` | PMS scheme catalog (102 rows) |
| `GET /api/entity-aliases` | Canonical alias dictionary |
| `GET /api/sectors` | Sector list |
| `GET /api/search/securities` | Yahoo Finance security search |
| `GET /api/mf-data/bulk`, `/top-ranked`, `/benchmark` | MF NAVs, top-ranked, benchmark returns |
| `GET /api/fx-rates` | FX rates |
| `GET /api/market/sector-heatmap` | ETF-driven sector heatmap |
| `GET /api/snapshots/:id`, `/holdings`, `/performance` | Snapshot reads (tenant-scoped) |
| `GET /api/themes/:id/financials` | Theme financial reads |

Phase B touched **zero** GET handlers. Any 401 you see on these from anonymous probes is pre-existing behaviour from `resolveActiveTenantId` (session required), not from the admin guard.

---

## 4. Global/Reference Write Routes Now System-Admin Only

After Phases A + B, the complete set of admin-restricted write routes:

### Admin user management (Phase A)
| Route | Guard |
|---|---|
| `GET    /api/admin/users` | `requireSystemAdmin` |
| `POST   /api/admin/users/:id/reset-password` | `requireSystemAdmin` |
| `DELETE /api/admin/users/:id` | `requireSystemAdmin` + protects any system admin from deletion |

### Global reference writes (Phase B — 12 routes)
| Route | Guard |
|---|---|
| `POST   /api/companies` | `checkSystemAdmin` |
| `PATCH  /api/companies/:id` | `checkSystemAdmin` (upgraded from session-only) |
| `POST   /api/companies/auto-resolve-tickers` | `checkSystemAdmin` |
| `POST   /api/companies/:id/resolve-ticker` | `checkSystemAdmin` |
| `POST   /api/entity-aliases` | `checkSystemAdmin` |
| `DELETE /api/entity-aliases/:id` | `checkSystemAdmin` |
| `POST   /api/pms-industry-schemes` | `checkSystemAdmin` |
| `POST   /api/pms-industry-schemes/bulk` | `checkSystemAdmin` |
| `PATCH  /api/pms-industry-schemes/:id` | `checkSystemAdmin` (upgraded from session-only) |
| `DELETE /api/pms-industry-schemes/:id` | `checkSystemAdmin` (corrected — was misclassified as TENANT) |
| `POST   /api/mf-manager-history` | `checkSystemAdmin` (upgraded from session-only) |
| `DELETE /api/mf-manager-history/:id` | `checkSystemAdmin` (upgraded from session-only) |

Behaviour matrix for all 15 of the above:
- Anonymous → `401 Unauthorized`
- Logged-in non-admin → `403 System admin access required`
- Ashok (system admin) → request proceeds normally with the original response shape

---

## 5. Tenant-Owned Write/Import Routes That Remain To Be Fixed

The following routes write tenant-owned data but do **not** currently pass through `resolveActiveTenantId` + `checkTenantRole`. They typically use only `getUserId(req)` for auth. Each one needs a tenant-context audit before invite-only beta:

### Imports & bulk operations
- `POST /api/snapshots/upload-wealth-register`
- `POST /api/mutual-funds/bulk-import`
- `POST /api/private-investments/import-excel`
- `POST /api/private-investments/bulk-create`
- `POST /api/private-equity/import`
- `POST /api/private-equity/bulk-create`
- `POST /api/debt-funds/import-screenshot`
- `POST /api/cas/parse`
- `DELETE /api/cas/imports`
- `POST /api/fixed-income/enrich`
- `POST /api/debt-funds/:id/populate`

### MF data enrichment (tenant-owned data even though it sits in `mutual_fund_data`)
- `POST /api/companies/:id/mf-data`
- `POST /api/companies/:id/mf-auto-populate`
- `POST /api/companies/:id/mf-link-scheme`
- `POST /api/companies/:id/mf-purchase-date`
- `POST /api/mf/research-add`

### Manual portfolios
- `POST   /api/manual-portfolios/:id/transactions`
- `DELETE /api/manual-portfolios/:id/transactions/:txId`
- `DELETE /api/manual-portfolios/:id/positions/:key`

### Themes / PMS churn / groups (already user-scoped but no formal tenant role check)
- `POST /api/themes/:id/companies`, `POST /api/themes/:id/sources`, `POST /api/themes/generate`
- `POST /api/pms-churn`, `DELETE /api/pms-churn/:id`
- `POST /api/groups`, `POST /api/groups/:id/members`, `DELETE /api/groups/:id/members/:userId`, `DELETE /api/groups/:id`

### Heavy analytical POSTs (need at least session + rate-limit)
- `POST /api/mf-decision-engine/top-market`
- `POST /api/mf/suggest-peers`
- `POST /api/mf/compare`
- `POST /api/bridge/compare`

---

## 6. UI Items That May Need Hiding for Non-System-Admin Users

The Phase-B server changes will surface as `403` errors in the UI for non-admin users. Before invite-only beta, the following UI affordances should be conditionally hidden when `req.user.isSystemAdmin !== true`. (No UI changes were made in Phase A or B per scope.)

| UI area | Action(s) to hide |
|---|---|
| Companies / dossier admin actions | "Create company", "Edit company fields", "Resolve ticker", "Auto-resolve all tickers" buttons |
| Entity aliases admin panel | "Add alias", "Delete alias" |
| PMS scheme catalog admin | "Add scheme", "Bulk import schemes", "Edit scheme", "Delete scheme" |
| MF manager history editor | "Add manager entry", "Delete manager entry" |
| Admin users page (`/admin/users` or similar) | Whole page — already 403s, but the menu entry should also disappear |
| Settings → System | Hide the entire "System administration" section if present |

Recommended implementation: expose `isSystemAdmin` on `GET /api/user` (or whatever the current "who am I" endpoint is) and gate UI conditionally in React. Server-side guards already exist and are the source of truth — UI is purely cosmetic.

---

## 7. Top 10 Remaining Tasks Before External Beta

Prioritised. Each item is a discrete, scoped piece of work.

1. **Tenant-context audit of all `getUserId`-only routes (Section 5).** Confirm every write touches only rows belonging to the caller's active tenant. Add `resolveActiveTenantId` + role check where missing. ETA: 1–2 days.
2. **Expand RLS to all tenant-owned tables.** Bring the remaining 20+ tables (portfolios, holdings, snapshots, dossiers, PE/PMS holdings, debt funds, insurance, fixed income, manual portfolios, themes, MF research, audit logs, …) under the same 4-policy template. Consider enabling `FORCE ROW LEVEL SECURITY` and a `BYPASSRLS` service role for internal jobs. ETA: 2–3 days.
3. **Hide admin-only UI affordances for non-admin users (Section 6).** Add `isSystemAdmin` to the `/api/user` payload and gate buttons. ETA: half a day.
4. **Auth hardening.**
   - Invite-code gate on `/api/register`.
   - Rate-limit and exponential backoff on `/api/login`.
   - Audit `express-session` cookie flags (`secure: true` in production, `sameSite: "lax"`, `httpOnly: true`).
   - Log failed-login attempts to `audit_logs`.
   ETA: 1 day.
5. **Rate-limit / auth the heavy analytical POSTs** (`mf-decision-engine/top-market`, `mf/suggest-peers`, `mf/compare`, `bridge/compare`). At minimum require `req.isAuthenticated()` and add per-user concurrency limits. ETA: half a day.
6. **Re-audit tenant invitation acceptance flow.** Verify that no acceptance path can set `is_system_admin = true` or escalate `tenant_members.role` to owner without owner approval. ETA: half a day.
7. **Production deployment hardening.**
   - `helmet` middleware (CSP, HSTS, X-Frame-Options, etc.).
   - Force HTTPS / trust-proxy configuration.
   - Verify CORS posture for any non-same-origin clients.
   - Production `DATABASE_URL` separation and connection pool sizing.
   ETA: 1 day.
8. **Modernise `scripts/backfillDefaultTenant.ts`** to query `users.is_system_admin` instead of the hardcoded `ROUTES_ADMIN_UUID`. Harmless today but a latent inconsistency. ETA: 1 hour.
9. **Automated guard regression tests in CI.** Convert `scripts/verifyPhaseBGuards.sh` into a proper test suite that exercises (anonymous, non-admin, admin) × (every guarded route) and fails the build on regressions. Add an equivalent for tenant isolation once §1 is done. ETA: 1 day.
10. **Beta-rollout checklist & runbook.**
    - Per-user data export ("right to data") procedure.
    - Per-user data deletion procedure.
    - Incident runbook for credential compromise / accidental data leak.
    - Documented backup/restore for the PostgreSQL database (snapshots + PITR if available).
    ETA: 1 day.

---

## Sign-Off Summary

| Question | Answer |
|---|---|
| Safe for the 4 current trusted users to keep using daily? | **Yes.** |
| Safe to invite 10–50 external beta users today? | **No.** Complete tasks 1–4 first. |
| Safe to flip to a public marketing-driven launch? | **No.** Complete all 10 tasks, plus security review by a second pair of eyes. |

Phase A and Phase B are foundational: they removed the hardcoded admin UUID and put global reference data behind a real, DB-driven guard. They do not — by design — close every gap. The remaining work above is the path from "internally usable" to "invite-only beta safe".

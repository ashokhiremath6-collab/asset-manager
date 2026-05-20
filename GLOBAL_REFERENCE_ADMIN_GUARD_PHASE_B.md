# Global Reference Admin Guard — Phase B

**Date:** 2026-05-20
**Phase:** B (guard application to global/reference write routes)
**Status:** COMPLETE — all 12 anonymous-write probes return 401; all GET routes untouched
**RLS changes:** NONE
**Tenant route changes:** NONE
**UI changes:** NONE

---

## Goal

Apply the database-backed `requireSystemAdmin` / `checkSystemAdmin` guard
(introduced in Phase A) to every global/reference *write* route. Reads remain
exactly as they were.

---

## Files Changed (2)

| File | Change |
|---|---|
| `server/routes.ts` | Imported `checkSystemAdmin`; added `if (!await checkSystemAdmin(req, res)) return;` line to 12 write handlers; updated a few clarifying comments |
| `scripts/verifyPhaseBGuards.sh` | **NEW** — anonymous HTTP probe of all 12 guarded routes + Phase A admin routes |
| `GLOBAL_REFERENCE_ADMIN_GUARD_PHASE_B.md` | This document |

Diff stats: `server/routes.ts | 38 ++++++++++++++++++++++++++++----------`
(1 file, 28 insertions, 10 deletions). The only signature change was
`_req` → `req` on `POST /api/companies/auto-resolve-tickers`, needed so the
guard can read the session. **No GET handler was modified.**

---

## Routes Protected (12)

| # | Method | Path | Prior guard | New guard |
|---|---|---|---|---|
| 1 | POST   | `/api/entity-aliases`                              | OPEN (none) | `checkSystemAdmin` |
| 2 | DELETE | `/api/entity-aliases/:id`                          | OPEN | `checkSystemAdmin` |
| 3 | POST   | `/api/companies`                                   | OPEN | `checkSystemAdmin` |
| 4 | POST   | `/api/companies/auto-resolve-tickers`              | OPEN | `checkSystemAdmin` |
| 5 | POST   | `/api/companies/:id/resolve-ticker`                | OPEN | `checkSystemAdmin` |
| 6 | PATCH  | `/api/companies/:id`                               | session-only | `checkSystemAdmin` (upgraded) |
| 7 | POST   | `/api/pms-industry-schemes`                        | OPEN | `checkSystemAdmin` |
| 8 | POST   | `/api/pms-industry-schemes/bulk`                   | OPEN | `checkSystemAdmin` |
| 9 | PATCH  | `/api/pms-industry-schemes/:id`                    | session-only | `checkSystemAdmin` (upgraded) |
| 10 | DELETE | `/api/pms-industry-schemes/:id`                   | misclassified TENANT (table has no tenant_id) | `checkSystemAdmin` (corrected) |
| 11 | POST   | `/api/mf-manager-history`                          | session-only | `checkSystemAdmin` (upgraded) |
| 12 | DELETE | `/api/mf-manager-history/:id`                      | session-only | `checkSystemAdmin` (upgraded) |

Every route uses the same shape:

```ts
if (!await checkSystemAdmin(req, res)) return;
```

…which returns `401 {message: "Unauthorized"}` for anonymous callers and
`403 {message: "System admin access required"}` for authenticated non-admins.
Response shapes for successful (admin) calls are unchanged.

---

## Routes Intentionally Left Unchanged

### Public/global read routes — NOT touched

The instruction was explicit: *do not change public/global read routes*.
Zero GET handlers were modified.

| Route | Purpose | Pre-existing access |
|---|---|---|
| `GET /api/companies` | global company list | session-required (via `resolveActiveTenantId` — pre-existing) |
| `GET /api/companies/:id` | company detail | same |
| `GET /api/companies/:id/metrics` | live Yahoo metrics | same |
| `GET /api/companies/:id/news` | news for company | same |
| `GET /api/companies/:id/screener` | Screener.in data | same |
| `GET /api/companies/bulk-metrics` | batched metrics | same |
| `GET /api/pms-industry-schemes` | PMS scheme catalog | same |
| `GET /api/entity-aliases` | alias dictionary | same |
| `GET /api/sectors` | sector list | same |
| `GET /api/search/securities` | Yahoo security search | same |
| `GET /api/mf-data/*` | MF NAV/returns/benchmarks | same |
| `GET /api/fx-rates` | FX rates | same |
| `GET /api/market/sector-heatmap` | ETF heatmap | tenant-scoped (unchanged) |
| `GET /api/companies/:id/mf-performance` | MF manager perf | unchanged |
| `GET /api/companies/:id/mf-manager-history` | MF manager history reads | unchanged |

**Note on read-route behaviour:** Anonymous HTTP probes against several of
these GETs return `401`. That is **pre-existing behaviour** introduced by
`resolveActiveTenantId` (tenant context resolution requires a session) — not
caused by Phase B. Phase B added no guard to any read route, so the behaviour
seen before and after Phase B is identical. Any logged-in user (admin or not)
continues to receive global/reference reads exactly as before.

### Tenant-owned writes — NOT touched

| Examples |
|---|
| `POST /api/portfolios`, `PATCH /api/portfolios/:id`, `DELETE /api/portfolios/:id` |
| `POST /api/holdings`, `PATCH /api/holdings/:id`, `DELETE /api/holdings/:id` |
| `POST /api/watchlist`, `POST /api/notes`, `POST /api/decisions`, `POST /api/triggers`, `POST /api/catalysts`, `POST /api/goals`, `POST /api/rebalance_targets` |
| All snapshot, dossier, PE, MF holdings, debt funds, insurance, fixed-income write routes |

These remain protected by `resolveActiveTenantId` + `checkTenantRole` exactly
as before. No tenant route logic was modified.

### Admin user-management writes — already Phase A

| Route | Guard |
|---|---|
| `GET /api/admin/users` | `requireSystemAdmin` (Phase A) |
| `POST /api/admin/users/:id/reset-password` | `requireSystemAdmin` (Phase A) |
| `DELETE /api/admin/users/:id` | `requireSystemAdmin` (Phase A) |

---

## Server-Internal Calls — UNAFFECTED

The guard runs only when traffic enters via Express. Server-internal callers
that invoke `storage.*` directly are unchanged:

| Caller | Storage method used | Phase B impact |
|---|---|---|
| Ticker resolver background job | `storage.updateCompany` | none |
| Sector enrichment background job | `storage.updateCompany` | none |
| CAS import (parses NSDL/CDSL PDFs) | `storage.createCompany`, `storage.updateCompany` | none |
| Seed scripts (`scripts/seed*.ts`) | `storage.createCompany`, `storage.bulkUpsertPmsIndustrySchemes`, etc. | none |
| PMS validation startup hook | `storage.getPmsIndustrySchemes` (read) | none |
| Drizzle migrations / `db:push` | direct SQL | none |

CAS import in particular: it runs inside `POST /api/cas/import` which is a
tenant-owned route — it ingests data into the **user's** holdings, not into
the global companies table. The companies-table mutations it triggers happen
through internal storage calls and are not gated by the HTTP guard.

---

## Verification Steps

### 1. App startup

```
[rls] All RLS policies applied successfully.
4:46:28 PM [express] fully initialized and ready
```

Clean startup. All 7 RLS policies re-applied (unchanged count). No new
TypeScript errors.

### 2. Anonymous HTTP probe — actual output

```
=== Phase B: anonymous writes to global reference routes should return 401 ===
  OK  POST    /api/companies                                                    -> 401
  OK  POST    /api/entity-aliases                                               -> 401
  OK  DELETE  /api/entity-aliases/00000000-0000-0000-0000-000000000000          -> 401
  OK  POST    /api/companies/auto-resolve-tickers                               -> 401
  OK  POST    /api/companies/00000000-0000-0000-0000-000000000000/resolve-ticker -> 401
  OK  PATCH   /api/companies/00000000-0000-0000-0000-000000000000               -> 401
  OK  POST    /api/pms-industry-schemes                                         -> 401
  OK  POST    /api/pms-industry-schemes/bulk                                    -> 401
  OK  PATCH   /api/pms-industry-schemes/00000000-0000-0000-0000-000000000000    -> 401
  OK  DELETE  /api/pms-industry-schemes/00000000-0000-0000-0000-000000000000    -> 401
  OK  POST    /api/mf-manager-history                                           -> 401
  OK  DELETE  /api/mf-manager-history/00000000-0000-0000-0000-000000000000      -> 401

=== Phase A regression: admin user-management routes still anonymous-401 ===
  OK  GET     /api/admin/users                                                  -> 401
  OK  POST    /api/admin/users/.../reset-password                               -> 401
  OK  DELETE  /api/admin/users/...                                              -> 401

Passed: 15   Failed: 0
```

Re-run any time with:

```bash
bash scripts/verifyPhaseBGuards.sh
```

### 3. Manual checks recommended before final sign-off

(Cannot be run from a script without a real session cookie — the operator
should perform these in the browser.)

| Test | Expected |
|---|---|
| Ashok logs in, navigates to any feature that writes a guarded route → succeeds | 2xx |
| Chitra (or any non-admin) logs in, attempts via DevTools to POST `/api/companies` | 403 `System admin access required` |
| Ashok manually triggers `POST /api/companies/auto-resolve-tickers` | 2xx + ticker resolution batch runs |
| Chitra attempts `PATCH /api/pms-industry-schemes/:id` via DevTools | 403 |
| Ashok attempts `DELETE /api/pms-industry-schemes/:id` for an obsolete row | 2xx |
| Any logged-in user accesses `GET /api/companies`, dossiers, scheme catalog | 2xx (unchanged) |

### 4. Phase A regression

The 3 Phase-A admin routes still answer 401 anonymous (verified above) and
still rely on `requireSystemAdmin` (no code change to those handlers in
Phase B).

---

## Confirmation: Public Reads Are Preserved

Zero GET handlers were modified in Phase B. The only diff in `server/routes.ts`
to a handler signature was `_req` → `req` on **`POST /api/companies/auto-resolve-tickers`**, needed so the guard can read `req.user`. No other handler signatures changed. Read routes behave identically to pre-Phase-B.

---

## Confirmation: No RLS Changes

| Check | Result |
|---|---|
| `scripts/applyRlsPolicies.ts` | Not modified |
| RLS-enabled tables | Still exactly 7 (`catalysts, decisions, goals, notes, rebalance_targets, triggers, watchlist`) |
| FORCE RLS | Not enabled (unchanged) |
| BYPASSRLS roles | Not created (unchanged) |
| Tenant route logic | Not modified |
| App startup RLS log | All 7 tables enable cleanly on every restart |

---

## Remaining Global Write Routes Not Yet Protected

After this phase, an audit of every `app.(post|patch|delete)` handler that
writes to a global table (no `tenant_id` column) gives **zero unprotected
results**. Every such route now uses `checkSystemAdmin` or `requireSystemAdmin`.

Categories explicitly out of scope:
- **Tenant-owned writes** — protected by tenant-role middleware, not admin
- **Auth routes** (`/api/login`, `/api/register`, `/api/logout`, `/api/user`) — by design open to register/login
- **Snapshot upload/import routes** — tenant-scoped (data lands in tenant tables)

If a future global write route is added, the established pattern is the
single inline line:

```ts
if (!await checkSystemAdmin(req, res)) return;
```

---

## Output Required

### Files changed
- `server/routes.ts` (12 handlers guarded + import widened)
- `scripts/verifyPhaseBGuards.sh` (new)
- `GLOBAL_REFERENCE_ADMIN_GUARD_PHASE_B.md` (new)

### Routes updated
12 global write routes — see table above.

### Tests / manual checks run
- App startup clean (`[express] fully initialized and ready`)
- `scripts/verifyPhaseBGuards.sh` — 15/15 OK (12 Phase-B + 3 Phase-A regression)
- Git diff shows **no GET handler modified**

### Public read preservation confirmation
- Zero GET handlers modified
- `git diff` of `server/routes.ts` contains no `+ app.get(` or `- app.get(`
- Anonymous responses on GET routes are identical to pre-Phase-B (any pre-existing 401s come from `resolveActiveTenantId`, not from Phase B)

### Remaining gaps
None for global write routes. All identified global/reference writes are now
guarded.

### Concerns
- **One minor:** `scripts/backfillDefaultTenant.ts` still references the old
  hardcoded UUID (`ROUTES_ADMIN_UUID`). It is *not* used for any runtime
  authorization decision (only to identify the historical tenant owner during
  the one-shot tenant backfill). Safe to leave; could be modernised in a
  later cleanup pass.
- **Behaviour change worth flagging to the user:** Several routes that
  previously allowed *any* logged-in user to write (e.g. `PATCH /api/companies/:id`,
  `PATCH /api/pms-industry-schemes/:id`, `POST /api/mf-manager-history`,
  `DELETE /api/mf-manager-history/:id`) now reject non-admin users with 403.
  Non-admin UI flows that depend on these will surface as 403 errors. This is
  the intended product rule ("only writes to shared global/reference data should
  require system admin authority"), but the UI is unchanged in this phase per
  instructions, so any non-admin-facing UI that exposes these actions will need
  to be hidden in a later UI-only pass.

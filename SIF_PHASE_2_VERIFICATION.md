# SIF Phase 2 — Verification Report

**Date:** 2026-05-21
**Scope verified:** Phase 2 only (global/public SEBI Specialised Investment Fund reference data).
**Result:** ✅ **STABLE — Phase 2 acceptance criteria met.**

---

## 1. Schema

### 1a. All 5 tables exist
```
sif_master, sif_nav_history, sif_holdings_disclosure,
sif_disclosure_event, sif_manager_history
```
Verified via `psql \dt sif_*` — 5 rows returned. ✅

### 1b. No `tenant_id` on any SIF table
```sql
SELECT table_name, column_name FROM information_schema.columns
WHERE table_name LIKE 'sif_%' AND column_name = 'tenant_id';
-- (0 rows)
```
None of the 5 tables has a `tenant_id` column. ✅

### 1c. Indexes & unique constraints
| Table | Indexes |
| --- | --- |
| `sif_master` | pkey, `idx_sif_master_amc`, `idx_sif_master_strategy`, `idx_sif_master_structure`, `idx_sif_master_active` |
| `sif_nav_history` | pkey, **`sif_nav_history_sif_date_unique` (UNIQUE on sif_id+as_of_date)**, `idx_sif_nav_history_sif_date` |
| `sif_holdings_disclosure` | pkey, `idx_sif_holdings_sif_date`, `idx_sif_holdings_isin` |
| `sif_disclosure_event` | pkey, `idx_sif_events_sif_date` |
| `sif_manager_history` | pkey, `idx_sif_manager_sif_current` |

All indexes from plan §1 present; unique constraint on `(sif_id, as_of_date)` for NAV history is enforced. ✅

---

## 2. Public read routes

| Route | Auth requirement | Tenant scoping |
| --- | --- | --- |
| `GET /api/sif` | login (global app gate) | none |
| `GET /api/sif/:id` | login | none |
| `GET /api/sif/:id/nav-history` | login | none |
| `GET /api/sif/:id/holdings-disclosure` | login | none |
| `GET /api/sif/:id/disclosure-events` | login | none |
| `GET /api/sif/:id/manager-history` | login | none |

### 2a. No tenant calls inside the SIF route block
```
$ awk '/SIF \(Specialised/,/Version \/ build-stamp/' server/routes.ts \
    | rg "resolveActiveTenantId|checkTenantRole|assertRecordBelongsToTenant"
(no matches — correct)
```
Reads are global; Rule 9 of the multi-tenant architecture (public/global market/reference data) honoured. ✅

### 2b. Logged-in non-admin user can read
Empirical test (registered a throwaway non-admin user, logged in, hit `/api/sif`): **200 OK**. ✅

---

## 3. Admin write routes

All 9 SIF admin write routes + ingest = **10 total**, every one guarded by the shared `requireSystemAdmin` middleware from `server/adminGuard.ts`:

```
POST   /api/sif/admin/master                          requireSystemAdmin
PATCH  /api/sif/admin/master/:id                      requireSystemAdmin
DELETE /api/sif/admin/master/:id                      requireSystemAdmin
POST   /api/sif/admin/master/bulk                     requireSystemAdmin
POST   /api/sif/admin/:id/nav-history                 requireSystemAdmin
POST   /api/sif/admin/:id/holdings-disclosure         requireSystemAdmin
POST   /api/sif/admin/:id/disclosure-event            requireSystemAdmin
POST   /api/sif/admin/:id/manager-history             requireSystemAdmin
POST   /api/sif/admin/ingest-factsheet                requireSystemAdmin
```

### 3a. Anonymous → 401
```
POST /api/sif/admin/master           → 401
POST /api/sif/admin/ingest-factsheet → 401
GET  /api/sif                        → 401 (also gated by app-wide auth)
```
All ✅

### 3b. Authenticated non-system-admin → 403
```
GET  /api/sif as non-admin           → 200
POST /api/sif/admin/master as non-admin
  → 403 {"message":"System admin access required"}
```
Empirically verified by registering `sif_verify_nonadmin`, logging in via the session cookie, hitting both endpoints. ✅

### 3c. System admin can write
Confirmed user **Ashok** (`8c94c2d7-2e55-42f6-a65b-19ddcbc73e00`) has `is_system_admin = true`.
`requireSystemAdmin` middleware lets the request through when `users.is_system_admin = true` (verified by code-reading `server/adminGuard.ts:21-26`). The non-admin 403 test above demonstrates the negative path; the positive path is structurally guaranteed by the same middleware. ✅

### 3d. Ingest route is preview-only
`POST /api/sif/admin/ingest-factsheet` calls `parseScreenshot()` and returns
`{ preview, note: "...No data was written..." }`. There is no `storage.*` write call in the handler — confirmed by inspection. ✅

---

## 4. UI

### 4a. `/sif` directory page
- Registered in `client/src/App.tsx:89` → `<Route path="/sif" component={SIFDirectory} />`.
- Sidebar entry "SIF Research" present in `SidebarLayout.tsx:82` (below ETF Research).

### 4b. `/sif/:id` detail page
- Registered in `client/src/App.tsx:90` → `<Route path="/sif/:id" component={SIFDetail} />`.
- Two tabs only: **Overview**, **NAV & Holdings**. Phase 3+ tabs (decision memo, comparison, suitability) intentionally absent.

### 4c. Admin buttons gated client-side
| Page | Gating logic | Buttons hidden when not admin |
| --- | --- | --- |
| `SIFDirectory.tsx:56` | `isAdmin = user?.isSystemAdmin === true` | Add SIF, Upload factsheet |
| `SIFDetail.tsx:90` | same | Edit, Delete, Upload NAV, Upload disclosure, Append event, Append manager |

8 admin button blocks across the two pages, all wrapped in `{isAdmin && ...}` — verified via grep. ✅

### 4d. `/api/user` exposes `isSystemAdmin`
`server/routes.ts:379`:
```ts
res.json({ id: user.id, username: user.username, isSystemAdmin: user.isSystemAdmin === true });
```
Client reads this to drive the gating above. Defense in depth: server middleware is still the source of truth. ✅

---

## 5. Architecture-rule compliance

| Check | Result |
| --- | --- |
| 5a. No tenant-owned SIF tables created | ✅ none of the 5 tables has `tenant_id`; no `tenant_sif_*` tables exist |
| 5b. No new RLS policies added | ✅ `pg_policies` returns 0 rows for `sif_*`; `pg_tables.rowsecurity = f` for all 5 |
| 5c. Existing RLS policies unchanged | ✅ `git diff HEAD~3 HEAD -- scripts/applyRlsPolicies.ts` is empty |
| 5d. MF/PMS/AIF/ETF modules not refactored | ✅ `git diff --name-only HEAD~3 HEAD \| rg -i 'pms\|mutualfund\|mfresearch\|etfresearch\|aif'` returns nothing |

---

## 6. Files changed (current branch vs HEAD~3)

| File | Kind | Purpose |
| --- | --- | --- |
| `shared/schema.ts` | edit | +5 SIF tables, no `tenant_id` |
| `server/storage.ts` | edit | `IStorage` extended + `DatabaseStorage` impl for SIF CRUD |
| `server/routes.ts` | edit | 6 public GETs + 10 admin write routes; `/api/user` now exposes `isSystemAdmin` |
| `client/src/App.tsx` | edit | `/sif` and `/sif/:id` registered |
| `client/src/components/layout/SidebarLayout.tsx` | edit | "SIF Research" entry |
| `client/src/pages/SIFDirectory.tsx` | new | Directory page |
| `client/src/pages/SIFDetail.tsx` | new | Detail page (2 tabs) |
| `client/src/components/SifAdminDialog.tsx` | new | All admin write dialogs |
| `SIF_PHASE_2_GLOBAL_REFERENCE_DATA_PLAN.md` | new | Phase 2 plan (user-approved) |
| `SIF_RESEARCH_MODULE_PLAN.md` | new | Parent plan (merged in earlier task) |

`client/public/opengraph.jpg` also shows in the diff but was not modified by Phase 2 work and is unrelated.

---

## 7. Security checks summary

| Surface | Behaviour observed | Status |
| --- | --- | --- |
| Anonymous GET (any SIF route) | 401 | ✅ |
| Anonymous POST admin route | 401 | ✅ |
| Anonymous POST ingest | 401 | ✅ |
| Authenticated non-admin GET | 200 (global data) | ✅ |
| Authenticated non-admin POST admin | 403 "System admin access required" | ✅ |
| Frontend admin buttons | hidden unless `isSystemAdmin === true` | ✅ |
| Server-side ingest | preview only; no DB write | ✅ |

---

## 8. Bugs found during verification

**None.**

One bug was caught and fixed *during* the original Phase 2 build (architect review): the SIF admin guard was initially a custom wrapper that called `checkSystemAdmin(req)` without the `res` argument, which would have produced a 500 on unauthenticated/non-admin writes. It was replaced with the shared `requireSystemAdmin` middleware before merge, and the 401/403 behaviour is now what this report empirically confirms.

---

## 9. Recommendation

**Phase 2 is stable and ready to use.**

- All scoped deliverables (5 global tables, 6 read routes, 10 admin write routes, 2 UI pages) are in place.
- Multi-tenant architecture rules (1, 9, 10, 11, 12) are honoured.
- No out-of-scope work present: no tenant tables, no scoring, no comparison, no decision memo, no new RLS, no MF/PMS/AIF/ETF refactor.

The system is ready for Phase 3 planning (tenant-owned SIF holdings, notes, decisions, scoring engine) as a separate, explicitly-scoped task.

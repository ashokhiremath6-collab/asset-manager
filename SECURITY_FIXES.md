# Phase 0 Security Fixes — Verification Checklist

## Changes Made

### 1. GET /api/snapshots — Data Leak Fixed
- **File:** `server/routes.ts`, `server/storage.ts`
- **Change:** Added `getSnapshotsByUserIds(userIds)` to the storage layer. The endpoint now
  requires authentication (`requireAuth`) and returns only snapshots belonging to the
  authenticated user's visible portfolio set (own portfolios + any group-shared portfolios).
- **All six internal call sites** (`buildMfFundInputs`, `/api/companies/by-portfolio`,
  MF data refresh, sector heatmap, correlation matrix) were updated to pass the visible
  user ID set instead of fetching all snapshots.

### 2. Ownership Checks for PATCH / DELETE Routes
- **File:** `server/routes.ts`
- **Routes patched:**
  - `PATCH /api/portfolios/:id` — verifies the portfolio belongs to a visible user before updating
  - `DELETE /api/portfolios/:id` — same ownership check before deletion
  - `DELETE /api/snapshots/:id` — resolves snapshot → portfolio → ownership check
  - `PATCH /api/holdings/:id` — resolves holding → snapshot → portfolio → ownership check
- **Behaviour:** Returns `403 Access denied` for cross-user access attempts; `404` if the
  record does not exist.

### 3. SESSION_SECRET Hardcoded Fallback Removed
- **File:** `server/index.ts`
- **Change:** The hardcoded fallback string `"equity-decision-desk-secret-key-change-in-prod"`
  has been removed. If `SESSION_SECRET` is missing in production (`NODE_ENV=production`),
  the server now **throws at startup** with a clear error message. In development, a
  clearly labelled local-only fallback is used so local dev still works without the secret set.
- **Required action:** Set `SESSION_SECRET` as a Replit Secret (see below).

---

## Required Environment Variable

| Variable | Required in | Description |
|---|---|---|
| `SESSION_SECRET` | Production | Random 32+ char string used to sign session cookies. Set in Replit → Secrets. |

Generate a suitable value:
```
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## Manual Verification Checklist

### Setup
1. Register two test accounts: **UserA** and **UserB**.
2. Log in as UserA, create a portfolio, add a snapshot and a holding. Note their IDs.
3. Log out.

### Test 1 — GET /api/snapshots does not leak cross-user data
- Log in as **UserB**.
- Call `GET /api/snapshots`.
- **Expected:** Response contains zero entries (or only UserB's own snapshots). UserA's snapshots must not appear.

### Test 2 — PATCH /api/portfolios/:id ownership check
- While logged in as **UserB**, call `PATCH /api/portfolios/<UserA-portfolio-id>` with `{"name":"hacked"}`.
- **Expected:** `403 Access denied` (or `404`). UserA's portfolio name must not change.

### Test 3 — DELETE /api/portfolios/:id ownership check
- While logged in as **UserB**, call `DELETE /api/portfolios/<UserA-portfolio-id>`.
- **Expected:** `403 Access denied`. UserA's portfolio must still exist.

### Test 4 — DELETE /api/snapshots/:id ownership check
- While logged in as **UserB**, call `DELETE /api/snapshots/<UserA-snapshot-id>`.
- **Expected:** `403 Access denied`. UserA's snapshot must still exist.

### Test 5 — PATCH /api/holdings/:id ownership check
- While logged in as **UserB**, call `PATCH /api/holdings/<UserA-holding-id>` with `{"currentValue":0}`.
- **Expected:** `403 Access denied`. UserA's holding value must be unchanged.

### Test 6 — SESSION_SECRET startup guard
- In a local shell, run `SESSION_SECRET="" NODE_ENV=production node dist/index.js` (or equivalent).
- **Expected:** Process exits immediately with:
  `Error: SESSION_SECRET environment variable is required in production.`

### Test 7 — Own data still accessible
- Log in as **UserA**.
- Verify `GET /api/snapshots` returns UserA's own snapshots.
- Verify `PATCH /api/portfolios/<UserA-portfolio-id>` succeeds.
- Verify `DELETE /api/snapshots/<UserA-snapshot-id>` succeeds.

---

## Remaining Risks (Not Fixed in Phase 0)

| # | Route / Area | Risk | Priority |
|---|---|---|---|
| 1 | `GET /api/portfolios/:id/snapshots` | No ownership check on read — any user can fetch another portfolio's snapshots by ID | Medium |
| 2 | `GET /api/snapshots/:id` and `GET /api/snapshots/:id/holdings` | No ownership check on individual snapshot/holdings read | Medium |
| 3 | All other PATCH/DELETE routes (private investments, PE funds, goals, simulations, debt funds, insurance, etc.) | Authenticated users can modify any record by guessing a UUID | Medium |
| 4 | `GET /api/portfolios` without `userId` filter on some internal routes | Startup migration code reads across all users — acceptable internally but should be audited | Low |
| 5 | No rate limiting on `/api/login` | Brute-force password attacks possible | Medium |
| 6 | `secure: false` on session cookie | Cookies sent over HTTP — acceptable in dev/Replit proxy but should be `true` behind a TLS proxy in production | Low |
| 7 | No CSRF protection | State-changing requests could be forged from another origin | Medium |

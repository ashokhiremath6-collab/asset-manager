# Statement import release check

Run `npm run verify:statement-imports` before changing supported bank, redemption, PMS, CAS or DBS imports. It runs TypeScript checks, RLS setup, targeted server tests and browser tests. The normal `npm test` also runs the project-wide checks. These tests use synthetic tenants and **anonymized, generated** PDF/XLSX bytes; no customer statement belongs in a committed fixture.

## Supported-path evidence

| Path | What the automated check proves |
| --- | --- |
| Kotak bank history | PDF bytes through multipart review and confirmation; multi-account ownership, retained originals, exact account identity, idempotency, atomic failure, tenant isolation and dated balances. |
| ICICI Detailed Statement | Multi-page PDF bytes through the same endpoints; combined or split transaction IDs/dates, row sequence, opening/closing and every running balance, coverage limited to listed dates, changed-file rejection, no writes on failed review, retained original and safe retry. |
| Debt, equity and Short Term Fund redemption | XLSX bytes through review and confirmation, including JSON-corrected holding timestamps, explicit choice when identifiers are incomplete, unchanged-evidence/version checks, verified proceeds, atomic rollback, tenant isolation and safe retry. No bank credit is invented. |
| PMS statement | Multipart confirmation with a server-signed review receipt bound to the exact PDF, value reconciliation, atomic first portfolio/snapshot/holding/attachment save, missing or changed-file rejection, and same-date retry rejection across the fund group. The AI extraction itself is **not** asserted by this generated fixture; verify a new layout privately before claiming support. |
| CAS statement | HTTP archival before password failure, retained bytes and tenant boundaries; confirmation accepts only source rows from the server-owned parse session, including MF, fixed-income and insurance figures, and rejects altered values before writes. The successful archive/reconciliation path is exercised separately. |
| DBS Investment Statement | Generated positioned PDF through multipart preview, printed totals and identity checks, server-side reconciliation recheck, changed-selection rejection, verified dated FX conversion, atomic confirmation, retained original bytes and idempotent retry. Missing holdings/sections and mixed portfolio numbers fail closed. |

## When a new real document fails

1. Record the **stage** (file recognition, extraction, review, selection or save), format, page/row count, and precise failure. Do not retry confirmation blindly.
2. Inspect the uploaded file privately in the workspace. Do not copy names, account numbers, PANs, folios, transactions or original PDF/XLSX bytes into tests or logs.
3. First run a **read-only** parser check against the actual upload. Verify every extracted row, account/owner identity, dates, opening and closing balance, and the claimed coverage. For redemptions verify type, sign, units, NAV and proceeds. An absent printed statement period does not imply full-year coverage.
4. Add a minimal, anonymized version of the newly observed layout **and** the saved-data state that exposed it. Test actual multipart preview and confirmation, an altered or omitted row, no write on failed review/confirmation, and retry behavior. Run the release check again before saying the format is supported.

This is a finite supported-layout gate, not a claim to parse every bank export. Production data is not copied into the test database. An unfamiliar layout must fail without importing partial financial history or deleting a retained statement.
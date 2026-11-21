---
name: Published database roles
description: How tenant RLS code should behave when custom PostgreSQL roles are not carried into the published database.
---

Custom PostgreSQL roles created in development may not exist in the published database. Published schema synchronization can also retain policy names while losing their predicates and `FORCE RLS`. The managed production owner may have `BYPASSRLS`, so it is not a safe fallback.

**Why:** A published Bank & Cash request failed because its dedicated development role was absent; inspection also showed the production owner had `BYPASSRLS`, the tables were not forced, and copied policies had empty predicates.

**How to apply:** Keep policy expressions and RLS enabled in the schema source of truth, not only in development setup scripts. Apply development security setup after schema synchronization, then publish through the supported schema-diff flow and inspect production predicates read-only. Never run production startup DDL or bypass RLS to make writes succeed. Request helpers must fail closed if the restricted role is absent and the current role can bypass RLS.

**Why explicit schema metadata matters:** Bank statement imports failed in production when policy names survived publishing but USING/WITH CHECK predicates did not. A successful development import alone did not catch that discrepancy. Regression checks must inspect both schema metadata and installed policy expressions.

Do not treat explicit schema policies or a locally generated Drizzle migration as proof that managed publishing will apply policy changes.

**Why:** On 2026-09-19, development catalog inspection showed the expected bank policy predicates, while the production read-replica inspection showed empty predicates. The managed publishing diff nevertheless reported no changes, and a new production app instance still rejected bank account inserts. Schema declarations and passing development tests were insufficient to verify the live repair.

**How to apply:** Check the actual managed publish diff and verify live behavior. If that diff omits observed policy differences, report the publishing/database blocker through Replit support rather than repeatedly promising that republishing fixes it. Production queries inspect a replica; distinguish that evidence from direct inspection of the live primary. Never work around this by bypassing RLS or adding production DDL.

**Support clarification (2026-09-19):** Replit Support confirmed that Publish does not synchronize RLS permission conditions. Their prescribed repair is user-run SQL in Database → Production → My Data → SQL Studio with Editing mode enabled. Do not tell the user that another publish alone repairs these conditions. Keep any support-directed manual permission repair separate from application startup/build automation, preserve tenant restrictions, and verify afterward with read-only inspection.

**SQL Studio execution lesson:** For support-directed user-run permission repairs, a single atomic `DO` statement avoids ambiguity about which statements the editor executes. A multi-statement selection repeatedly produced no visible result; the single statement produced “Executed. No rows,” and subsequent read-only production inspection confirmed the intended predicates. An empty result is normal for DDL, but always verify the catalog rather than assuming success from the editor alone.

On PostgreSQL 16, a `CREATEROLE` user may create a role but cannot immediately `ALTER` it. Create it with all safe attributes, validate them on later starts, then explicitly grant the new role to the creator so `SET ROLE` is allowed. Do not use `ADMIN current_user`: managed grantors can reject that as granting admin back to the grantor.

Treat a long publish warning as a list of actual catalog changes, not proof of data deletion or a clean code-only release. Compare predicates, role membership, and row-security flags across environments; preserve existing restrictive predicates rather than replacing them merely for parity. In particular, the deployed document policies reject an empty tenant setting and the development setup must preserve that behavior.

**Why:** A single preview bundled legitimate missing isolation predicates, unnecessary replacements of stronger live document policies, and a stale development cash-flow rule that omitted a supported class.

**How to apply:** Inspect the generated SQL, check existing production rows against intended constraints read-only, and rehearse the reviewed batch in an explicitly development-only transaction that rolls back. Recheck the actual Publish screen and live catalog; a rehearsal is not a production migration or tenant-isolation certification.
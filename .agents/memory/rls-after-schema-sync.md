---
name: RLS after schema sync
description: Required ordering between Drizzle schema pushes and tenant-policy application.
---

Always run the RLS policy application after the final schema push. Do not run another schema push between policy application and tenant-isolation tests.

**Why:** A schema push can reset policies or row-security settings on protected tables. Application startup is not proof of tenant isolation. Enabled RLS with no policies denies access; disabled RLS can allow it. Check the actual settings rather than assuming the failure mode.

**How to apply:** Use the managed startup order `db:push && db:rls && ...`. If any validation or agent runs `db:push` separately afterward, rerun `db:rls` (or restart the managed workflow) before testing or delivering.

Release-test preparation must apply the development database's policies before integration tests, rather than depending on an earlier application startup. Do not restart a schema-syncing workflow during the test run.

**Why:** The CAS isolation test allowed a forged insert before policy reapplication and passed afterward without changing its rejection requirement. Tests need a deterministic security setup, not weakened assertions.

Existing CHECK constraints may remain unchanged after a successful Drizzle schema push.

**Why:** Widening a ledger asset-class allowlist in the schema declaration did not widen the existing database constraint; the push reported success anyway.

**How to apply:** Inspect the development constraint with `pg_get_constraintdef`, apply the matching additive change to the development database, and verify a real insert. Publish carries the development schema diff to production; do not add production startup/build migration code.

Advanced protections must be checked in production separately from table/column synchronization; a successful publish does not prove that custom triggers or FORCE ROW LEVEL SECURITY are installed.

**Why:** On 2026-10-13, production had AIF tables with enabled but not forced RLS and lacked all three required guard triggers, while development had every protection. Uploading an attachment succeeded, but the accounting save correctly failed closed with 503.

**How to apply:** Compare catalog flags and enabled trigger definitions directly, keep write-readiness checks enforced, and obtain explicit approval for any security-configuration repair. Production access is read-only for the agent; use the documented, user-operated SQL runner for approved advanced protections rather than adding startup DDL or assuming another publish will restore them.

Release checks against the build database are not proof of deployed database readiness. Document protection checks must remain read-only, inspect the actual predicates and restricted-role privileges, and reject missing parent consistency guards.

**Why:** Managed publishing can omit advanced protections even when development passes. A build gate reduces risk but cannot certify a different database.

**How to apply:** Pair a pre-build gate with authenticated runtime verification; show an access error, not an empty document register, when verification fails. Never automatically repair security rules or replay document/financial writes.
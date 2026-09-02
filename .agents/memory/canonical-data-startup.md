---
name: Canonical data startup ownership
description: Rules separating normal application startup from global reference-data bootstrap and maintenance.
---

Normal application startup and quote refresh must only read the security master, PMS scheme directory, and PE fund directory. They must not seed, reconcile, overwrite, prune, or repair those canonical records.

**Why:** If code-owned seed lists run on every boot, deployments and rollbacks can silently redefine or delete database-owned business data.

**How to apply:** Use the explicit advisory-locked canonical bootstrap only for intentional initialization. It may insert missing PMS/PE records but never overwrite or prune existing ones. Security backfill retains its trusted-source and tenant link-only rules.

Publishing curated identities does not activate them in production because startup is intentionally read-only. A system-admin refresh may explicitly bootstrap identities before collecting and persisting quotes; this sequence was production-confirmed on September 2, 2026.

**Why:** Fresh quotes can exist under provider keys while holdings remain statement-priced until production aliases and security links are populated.

**How to apply:** After publishing identity changes, run the protected admin refresh once and verify holdings display Live. Do not restore startup writes.
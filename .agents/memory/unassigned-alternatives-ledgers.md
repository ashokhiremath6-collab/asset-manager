---
name: Unassigned Alternatives ledgers
description: Tenant and ownership consistency rules for PMS/Alternatives cash flows when no entity is assigned.
---

PMS and Alternatives cash-flow rows may have a null entity when their parent portfolio is also unassigned. Consistency guards must compare parent and child ownership with null-safe equality while always requiring the same tenant and portfolio. When production retains an older trigger that rejects null entities, preserve the source append-only ledger and project it through the destination portfolio at read time instead of fabricating ownership.

**Why:** A production-retained shared reconciliation trigger treated every null entity as invalid, so legitimate unassigned Fixed Income history could not migrate into Alternatives even though both source and destination were unassigned. Managed publish schema diffs did not replace that database function.

**How to apply:** Prefer a PMS-specific database trigger that validates portfolio, tenant, and entity together with `IS NOT DISTINCT FROM`. Application behavior must also tolerate a retained old trigger: for provenance-linked unassigned transfers, keep the Fixed Income ledger authoritative and expose it as destination cash flows to every Alternatives reader. Never bypass the guard, drop history, or assign a fabricated owner merely to make an insert succeed.
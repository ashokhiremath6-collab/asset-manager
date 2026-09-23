---
name: Unassigned Alternatives ledgers
description: Tenant and ownership consistency rules for PMS/Alternatives cash flows when no entity is assigned.
---

PMS and Alternatives cash-flow rows may have a null entity when their parent portfolio is also unassigned. Consistency guards must compare parent and child ownership with null-safe equality while always requiring the same tenant and portfolio.

**Why:** A production-retained shared reconciliation trigger treated every null entity as invalid, so legitimate unassigned Fixed Income history could not migrate into Alternatives even though both source and destination were unassigned.

**How to apply:** Use a PMS-specific database trigger that validates portfolio, tenant, and entity together with `IS NOT DISTINCT FROM`; apply the same rule to correction parents. Never bypass the guard or assign a fabricated owner merely to make an insert succeed.
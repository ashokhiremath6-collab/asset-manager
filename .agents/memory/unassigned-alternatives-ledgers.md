---
name: Unassigned Alternatives ledgers
description: Tenant and ownership consistency rules for PMS/Alternatives cash flows when no entity is assigned.
---

PMS and Alternatives cash-flow rows may have a null entity when their parent portfolio is also unassigned. Consistency guards must compare parent and child ownership with null-safe equality while always requiring the same tenant and portfolio. When production retains an older trigger that rejects null entities, preserve the source append-only ledger and project it through the destination portfolio at read time instead of fabricating ownership.

**Why:** A production-retained shared reconciliation trigger treated every null entity as invalid, so legitimate unassigned Fixed Income history could not migrate into Alternatives even though both source and destination were unassigned. Managed publish schema diffs did not replace that database function.

**How to apply:** Prefer a PMS-specific database trigger that validates portfolio, tenant, and entity together with `IS NOT DISTINCT FROM`. Application behavior must also tolerate a retained old trigger: for provenance-linked unassigned transfers, keep the Fixed Income ledger authoritative and expose it as destination cash flows to every Alternatives reader. Never bypass the guard, drop history, or assign a fabricated owner merely to make an insert succeed.

The read-time transfer fallback does not fix new cash-flow saves. Verify the actual production trigger attachment before claiming a save-error repair is live; correct local trigger declarations and republishing are not proof that the production attachment changed.

**Why:** A later production inspection confirmed that new unassigned Alternatives investment batches still used the retained shared trigger, even though the workspace declared a null-safe PMS-specific guard.

**How to apply:** Diagnose with read-only production trigger and parent-ownership checks. Obtain approval for the targeted production database-rule repair; do not work around it by changing financial records, fabricating an owner, or weakening tenant validation.

For an approved manual ownership data correction, prefer one guarded, atomic SQL statement if the production SQL runner fails to execute a selected multi-statement batch.

**Why:** Repeated batch Run attempts showed no results or ownership change, while the per-statement triangle successfully executed a read-only connection test. The cause of the batch UI behavior was not established.

**How to apply:** Keep all ownership checks and concurrency locks inside the single statement; verify the actual production records afterward. A zero-row write result alone does not prove success.
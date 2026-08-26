---
name: Debt fund ownership
description: Ownership rules for Debt Fund imports, assignment, filtering, and review
---

Rule: Debt Fund records should carry the source statement/register owner as a
tenant-valid entity ID. Imports must preserve the reviewed owner, and existing
unassigned funds need visible assignment controls.

**Why:** Unassigned Debt Funds appeared under Hiremath Family because the
primary group includes unassigned assets, while the page gave no indication
that all ownership values were missing.

**How to apply:** Resolve exact source owner names to tenant entities during
review, validate the entity belongs to the active tenant on every create,
import, and update path, show ownership in the UI, and never infer an owner
from the creator account alone.
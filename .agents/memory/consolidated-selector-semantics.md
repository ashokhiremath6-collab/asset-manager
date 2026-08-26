---
name: Consolidated selector semantics
description: How an explicit consolidated family selection interacts with the global sidebar branch filter
---

Rule: the page-level Direct Stocks selector is authoritative over the sidebar
branch. “Hiremath Family Consolidated” means Hiremath Family + Varun +
Supriya; ordinary page selections such as Varun mean that selected branch.
Neither may be intersected with the sidebar’s current branch.

**Why:** Intersecting the page selector with sidebar “Hiremath Family” made
consolidated display the same ₹28.79 Cr as the primary branch, and made an
explicit Varun selection blank because no holding belongs to both branches.

**How to apply:** Explicit ordinary branch/entity selections remain scoped to
that branch/entity. The explicit consolidated selection includes all tenant
entities plus eligible unassigned primary-family holdings. Apply this same
authoritative scope to snapshot eligibility, active-snapshot selection,
holdings, totals, classifications, and empty states; fixing only the holdings
query still leaves branch pages blank.
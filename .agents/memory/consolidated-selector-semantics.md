---
name: Consolidated selector semantics
description: How an explicit consolidated family selection interacts with the global sidebar branch filter
---

Rule: when a page has an explicit “Hiremath Family Consolidated” selector,
that selection means Hiremath Family + Varun + Supriya. It must not be
intersected with the sidebar’s currently selected family branch.

**Why:** Intersecting the explicit consolidated selection with the sidebar
“Hiremath Family” scope made consolidated display the same ₹28.79 Cr as the
primary branch instead of the all-branch total.

**How to apply:** Explicit ordinary branch/entity selections remain scoped to
that branch/entity. The explicit consolidated selection is authoritative for
the page and includes all tenant entities plus eligible unassigned primary
family holdings.
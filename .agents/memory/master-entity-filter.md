---
name: Master entity filter
description: Rules for the global sidebar entity/family-group filter that every page must honor
---

The sidebar Select (EntityFilterContext) is the single source of the active entity scope: "all" | "group:<id>" | "entity:<id>", persisted in localStorage.

**Rules:**
- Family-group members are matched by entity NAME (family_group_members stores entityName strings, not FKs); normalize with trim+uppercase.
- The primary family group (name lacking "supriya"/"varun") and the consolidated group also own the UNASSIGNED/untagged bucket — server endpoints accept `includeUnassigned=1` alongside `entityIds=a,b`; both /api/dashboard and /api/dashboard/classification reject unknown ids with 400.
- Any page that shows totals must derive them from the SAME filtered rows it lists (client-derived summaries on PE/Private Investments/PMS/Alternatives; server params on dashboard/foreign-summary). Filtering rows but not cards was the main review failure mode.
- An implicit page default must never override an active sidebar selection. Explicit page-level choices may override it only until the sidebar changes again; then the page follows the new sidebar scope.
- Snapshot-driven pages must select the newest snapshot owned by the active scope. Explicit entity tags establish ownership; in a mixed other-branch snapshot, one unassigned row must not hijack the primary family's view. Fully unassigned snapshots still belong to the group owning that bucket.
- A Whole Family list over branch-specific snapshots must merge each non-consolidated branch's newest eligible snapshot; never represent the family with the single newest workspace-wide snapshot.

**Why:** group membership has no FK path, untagged rows would silently vanish from family totals otherwise, and entity-specific historical uploads can be newer than another branch's current snapshot without replacing other branches.

The sidebar-reset rule prevents a default or stale family selection from silently showing other owners' stocks after the user selects one entity.

**How to apply:** any new page or endpoint must consume useEntityFilter() (matchesId/matchesName/entityIds/includeUnassigned) and keep list + aggregates on one dataset. Seed renames of family groups must be rename-in-place (seed matches by name; naive rename duplicates) — see server/seed-family-groups.ts RENAMES map.

Primary-family fallback includes known entities with no non-consolidated branch membership, not just rows without an entity.

**Why:** Family Summary assigned those entities' bank balances to the primary family while the sidebar's explicit-member filter omitted them, producing a same-branch discrepancy despite identical underlying valuations.

**How to apply:** Resolve primary branch scope from the same membership fallback on client and server. Preserve explicit assignments to other branches, exact individual selections, source ownership and balances; do not change membership records to hide an aggregation mismatch.

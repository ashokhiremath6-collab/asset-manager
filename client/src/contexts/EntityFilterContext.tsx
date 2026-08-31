import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";

// Global "master" entity filter, selectable from the sidebar and applied by
// every page. Selection values:
//   "all"           — no filter
//   "group:<id>"    — a family group (resolved to its member entities)
//   "entity:<id>"   — one individual entity
type Entity = { id: string; name: string };
type FamilyGroup = { id: string; name: string; isConsolidated: boolean; displayOrder: number };
type FamilyGroupMember = { groupId: string; entityName: string };

const STORAGE_KEY = "masterEntityFilter";

export interface EntityFilterValue {
  selection: string;
  setSelection: (v: string) => void;
  /** null = no filter. Otherwise the entity ids the selection resolves to. */
  entityIds: string[] | null;
  /** Uppercased entity names for rows that only carry a free-text entityName. */
  entityNames: Set<string> | null;
  /** True when untagged/unassigned rows should be included (primary family group). */
  includeUnassigned: boolean;
  /** Convenience predicates for filtering rows. */
  matchesId: (entityId: string | null | undefined) => boolean;
  matchesName: (entityName: string | null | undefined) => boolean;
  isActive: boolean;
  label: string;
  entities: Entity[];
  groups: FamilyGroup[];
  members: FamilyGroupMember[];
}

const EntityFilterContext = createContext<EntityFilterValue | null>(null);

/**
 * Resolve a selection string ("all" | "group:<id>" | "entity:<id>") into
 * entity ids/names + match predicates. Shared by the global sidebar filter
 * and page-local filters (e.g. the LRS list view) so both scope identically.
 */
export function resolveEntitySelection(
  selection: string,
  entities: Entity[],
  groups: FamilyGroup[],
  members: FamilyGroupMember[],
) {
  const norm = (s: string | null | undefined) => (s || "").trim().toUpperCase();
  let entityIds: string[] | null = null;
  let includeUnassigned = false;
  let label = "All entities";

  if (selection.startsWith("entity:")) {
    const id = selection.slice("entity:".length);
    const ent = entities.find(e => e.id === id);
    if (ent) { entityIds = [ent.id]; label = ent.name; }
  } else if (selection.startsWith("group:")) {
    const id = selection.slice("group:".length);
    const group = groups.find(g => g.id === id);
    if (group) {
      label = group.name;
      if (group.isConsolidated) {
        entityIds = entities.map(e => e.id); // everyone
        includeUnassigned = true;
      } else {
        const memberNames = new Set(members.filter(m => m.groupId === id).map(m => norm(m.entityName)));
        entityIds = entities.filter(e => memberNames.has(norm(e.name))).map(e => e.id);
        // The primary family branch (not a Supriya/Varun branch) also owns
        // untagged rows — same fallback rule the Family Summary uses.
        includeUnassigned = !["supriya", "varun"].some(k => group.name.toLowerCase().includes(k));
      }
    }
  }

  const idSet = entityIds ? new Set(entityIds) : null;
  const entityNames = entityIds
    ? new Set(entities.filter(e => idSet!.has(e.id)).map(e => norm(e.name)))
    : null;

  const matchesId = (entityId: string | null | undefined) => {
    if (!idSet) return true;
    if (!entityId) return includeUnassigned;
    return idSet.has(entityId);
  };
  const matchesName = (entityName: string | null | undefined) => {
    if (!entityNames) return true;
    const n = norm(entityName);
    if (!n || n === "—") return includeUnassigned;
    return entityNames.has(n);
  };

  return { entityIds, entityNames, includeUnassigned, matchesId, matchesName, label };
}

export function EntityFilterProvider({ children }: { children: ReactNode }) {
  const [selection, setSelectionState] = useState<string>(() => {
    try { return localStorage.getItem(STORAGE_KEY) || "all"; } catch { return "all"; }
  });
  const setSelection = (v: string) => {
    setSelectionState(v);
    try { localStorage.setItem(STORAGE_KEY, v); } catch { /* ignore */ }
  };

  const { data: entities = [] } = useQuery<Entity[]>({
    queryKey: ["/api/entities"],
    queryFn: async () => {
      const r = await fetch("/api/entities", { credentials: "include" });
      if (!r.ok) return [];
      return r.json();
    },
    staleTime: 5 * 60 * 1000,
  });

  const { data: fg } = useQuery<{ groups: FamilyGroup[]; members: FamilyGroupMember[] }>({
    queryKey: ["/api/family-groups"],
    queryFn: async () => {
      const r = await fetch("/api/family-groups", { credentials: "include" });
      if (!r.ok) return { groups: [], members: [] };
      return r.json();
    },
    staleTime: 5 * 60 * 1000,
  });
  const groups = useMemo(
    () => (fg?.groups || []).slice().sort((a, b) => a.displayOrder - b.displayOrder),
    [fg],
  );
  const members = fg?.members || [];

  // If the stored selection points at an entity/group that no longer exists, reset.
  useEffect(() => {
    if (selection === "all" || entities.length === 0) return;
    if (selection.startsWith("entity:") && !entities.some(e => `entity:${e.id}` === selection)) setSelection("all");
    if (selection.startsWith("group:") && groups.length > 0 && !groups.some(g => `group:${g.id}` === selection)) setSelection("all");
  }, [selection, entities, groups]);

  const value = useMemo<EntityFilterValue>(() => {
    const resolved = resolveEntitySelection(selection, entities, groups, members);
    return {
      selection, setSelection, entities, groups, members, ...resolved,
      isActive: resolved.entityIds !== null,
    };
  }, [selection, entities, groups, members]);

  return <EntityFilterContext.Provider value={value}>{children}</EntityFilterContext.Provider>;
}

export function useEntityFilter(): EntityFilterValue {
  const ctx = useContext(EntityFilterContext);
  if (!ctx) {
    // Pages render outside the provider only in tests; behave as "no filter".
    return {
      selection: "all", setSelection: () => {}, entityIds: null, entityNames: null,
      includeUnassigned: false, matchesId: () => true, matchesName: () => true,
      isActive: false, label: "All entities", entities: [], groups: [], members: [],
    };
  }
  return ctx;
}

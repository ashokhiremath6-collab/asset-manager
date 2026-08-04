---
name: Duplicate entities & name-dedup blanking
description: Why entity dropdowns render blank and how the duplicate-entity self-heal works
---
Imports have created duplicate `entities` rows (same name, sometimes NULL tenant_id). `GET /api/entities` dedupes by lowercase name, so records tagged with the collapsed-away duplicate ID render a BLANK controlled Select (value has no matching option) — the data is assigned, only display breaks.

**Why:** Radix Select with a controlled value not present in options shows nothing; `|| "none"` only catches null/undefined, not stale IDs.

**How to apply:** A self-heal in `GET /api/entities` merges same-name duplicates per tenant (advisory-lock transaction, repoints all entity_id FK tables, deletes dups; never merges into an unowned entity, skips groups referenced by another tenant, rechecks every 5 min). If a new table gains an `entity_id` FK to `entities.id`, add it to the merge's refTables list or deletes will FK-fail. Prefer resolving to an existing entity by name instead of creating new entities in import flows.

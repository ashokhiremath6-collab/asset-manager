---
name: Equity-line free-text entity names
description: equity_line_holdings.entity_name is free text; exact-match filters silently drop rows whose spelling differs from the canonical entity name
---
equity_line_holdings rows carry a free-text `entity_name`, not an entity FK. The Dashboard entity filter matches these names EXACTLY (case-insensitive) against selected entities' names, while the Family Summary falls back any unmatched name to the primary group.

**Why:** In production, Bank Cash rows say "Astec Crop Care" while the entity is "Astec Crop Care Pvt Ltd" — the Dashboard family-group filter drops them (₹84L, ~0.23% of the primary group) while the Family Summary still counts them. Within the 0.5% parity tolerance today, but it is the exact mechanism that would grow into a visible mismatch.

**How to apply:** Both surfaces now share one rule (makeFreeTextNameMatcher / makeResolveGroupForName in server/familySummaryBucketing.ts): a name matching a known entity is honored; an unknown/misspelled name falls to the unassigned bucket (dashboard includeUnassigned=1) / primary group (summary). Any NEW filter or bucketing over equity_line_holdings must reuse this shared helper — never exact-match entity_name directly.

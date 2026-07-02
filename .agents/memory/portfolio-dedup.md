---
name: Shared-group portfolio dedup
description: Why dashboard aggregation must dedupe same-name portfolios entity-aware, keeping newest snapshot
---

Rule: when aggregating portfolios across shared-group users, dedupe by
type + normalized name + entityId, keeping the entry with the newest
snapshot asOfDate (tie-break: newest createdAt). MUTUAL_FUND keeps
historical name-only dedup.

**Why:** Different users in the shared group import the same real-world
register, creating duplicate portfolios (two "Direct Equity" portfolios
nearly doubled the dashboard total). But the SAME scheme name legitimately
repeats across family entities (production has "Wallfort PMS" ×4 with 4
entities, "Girik Multicap Growth PMS" ×2) — name-only dedup would wrongly
collapse those, so entityId must be part of the key for non-MF types.

**How to apply:** Any new endpoint that sums or lists portfolios across
the tenant/shared group must run entries through the shared dedup helper
before totalling. Snapshot asOfDate strings look like "01-Jul-2026" —
replace dashes with spaces before Date.parse. Prefer newest snapshot date,
NOT newest createdAt (the stale duplicate can have the later createdAt).

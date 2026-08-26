---
name: Shared-group portfolio dedup
description: Why dashboard aggregation must dedupe same-name portfolios entity-aware, keeping newest snapshot
---

Rule: when aggregating portfolios across shared-group users, dedupe by
type + normalized name + entityId, keeping the entry with the newest
snapshot asOfDate (tie-break: newest createdAt). MUTUAL_FUND keeps
historical name-only dedup. For shared DIRECT_EQUITY/FOREIGN_STOCKS
registers with holding-level owners, first combine duplicate portfolio
histories and select each owner's newest complete holding set; never choose
one newest portfolio/snapshot for every owner.

**Why:** Different users in the shared group import the same real-world
register, creating duplicate portfolios (two "Direct Equity" portfolios
nearly doubled the dashboard total). But the SAME scheme name legitimately
repeats across family entities (production has "Wallfort PMS" ×4 with 4
entities, "Girik Multicap Growth PMS" ×2) — name-only dedup would wrongly
collapse those, so entityId must be part of the key for non-MF types. Direct
equity imports can update only one branch, so whole-snapshot newest-wins also
silently drops owners absent from the latest import.

**How to apply:** Any new endpoint or client view that sums/lists portfolios
across the tenant must dedupe before totalling. Ordinary portfolios use the
newest statement date, not upload time. Holding-owned equity must group all
same-register snapshots across duplicate records, then use newest statement
date independently per owner; row UUID dedup is insufficient.

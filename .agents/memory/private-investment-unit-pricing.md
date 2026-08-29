---
name: Private investment unit pricing
description: Durable calculation, zero-value, and provenance rules for unit-priced private investments.
---

When quantity and a unit price are both present, their product is authoritative for the corresponding total. Missing unit inputs preserve legacy explicitly entered totals. Numeric zero is a valid quantity, price, valuation, exit value, and MOIC; never treat it as missing.

**Why:** Private investments can be fully exited, written off, or marked to zero. Truthiness checks silently converted those real outcomes into missing data, while independently editable unit and total values could drift.

**How to apply:** Normalize create, edit, import, correction, summary, and AI-consumer paths through the same effective-value rules. Exited performance uses realized proceeds when provided, including zero.

Only records with explicit manual provenance may be overwritten directly. Imports must not refresh a matching manual record; unknown legacy provenance remains source-backed and uses append-only corrections.

**Why:** Older rows cannot prove whether they came from evidence-bearing statements, while newly created manual rows need a functional direct-edit path.

**How to apply:** Set provenance at creation/import boundaries and preserve correction overlays as deltas rather than copied full rows.
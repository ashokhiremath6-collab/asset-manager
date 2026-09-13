---
name: Private investment unit pricing
description: Durable calculation, zero-value, and provenance rules for unit-priced private investments.
---

When quantity and a unit price are both present, their product is authoritative for the corresponding total. Missing unit inputs preserve legacy explicitly entered totals. Numeric zero is a valid quantity, price, valuation, exit value, and MOIC; never treat it as missing.

**Why:** Private investments can be fully exited, written off, or marked to zero. Truthiness checks silently converted those real outcomes into missing data, while independently editable unit and total values could drift.

**How to apply:** Normalize create, edit, import, correction, summary, and AI-consumer paths through the same effective-value rules. Exited performance uses realized proceeds when provided, including zero.

Explicit total edits must not be silently replaced by old unit prices. With unchanged positive units, derive the corresponding unit price from the edited total; without positive units, clear that price as unknown. Investment amount and current valuation are separate instructions.

**Why:** A user-entered investment total reverted to the old quantity × price even though the editor reported success. Keeping unit-derived read semantics requires reconciling the edit intent before saving, not discarding it during normalization.

**How to apply:** Compare submitted values with the effective prior record, including full-form submissions with unchanged unit fields. Reject conflicting simultaneous total/unit changes. Store derived prices with the audited correction; never rewrite imported evidence or infer a matching current valuation.

Only records with explicit manual provenance may be overwritten directly. Imports must not refresh a matching manual record; unknown legacy provenance remains source-backed and uses append-only corrections.

**Why:** Older rows cannot prove whether they came from evidence-bearing statements, while newly created manual rows need a functional direct-edit path.

**How to apply:** Set provenance at creation/import boundaries and preserve correction overlays as deltas rather than copied full rows.
---
name: Atomic transaction batches
description: Durable rules for multi-row asset transactions and mutual/liquid fund switches.
---

Multi-row transaction submissions must be processed in order inside one database transaction, with deterministic position or portfolio locks acquired before availability checks. Never implement batch entry as a client loop of separate requests.

**Why:** Partial saves make same-day trade sequences ambiguous, and concurrent sell/redemption requests can otherwise both pass against the same starting balance.

**How to apply:** Preserve single-row compatibility, but validate and authorize every row before writing. Earlier rows in a batch must affect later sell, redemption, and switch-out availability.

Fund switches are one coordinated, value-conserving operation: exactly one Switch Out and one Switch In share a pair identifier and effective date. The server derives destination units as source units × source NAV ÷ destination NAV and rejects incomplete or unbalanced pairs.

**Why:** Treating switch legs as unrelated redemption/purchase rows can invent or lose value and incorrectly count the destination leg as a new external contribution.

**How to apply:** Enforce pair cardinality, dates, asset types, NAV positivity, and conversion server-side for every mutual-fund, liquid-fund, or short-term-fund switch path.

Ledger edits and user-visible deletes are audited corrections, not destructive row mutations. Keep imported evidence immutable; append an exact reversal and, for edits, a replacement. Only the current unreversed/uncorrected head may be acted on.

**Why:** Directly mutating imported evidence breaks traceability, while allowing actions on stale ancestors can apply holding effects twice.

**How to apply:** Resolve current heads from reversal/correction lineage on both client and server. Linked switch corrections must lock and update both legs atomically; dividend reversals stay unit-neutral and net their cash flow to zero.

Imported-holding overlays must persist only the reviewed field delta, not a copied full effective row.

**Why:** Replaying a full-row correction can mask a later legitimate import or ledger transaction by restoring stale quantity, cost, or value fields.

Compact fund entry must still require dated unit/NAV evidence: choose two of amount, units and NAV and explicitly calculate the third. A switch entered here is always a paired operation, not a standalone leg.

**Why:** The simpler amount-first reference flow must not silently reuse a current NAV for a historical purchase or treat a fund switch as external cash.

**How to apply:** Reuse existing atomic ledger endpoints for simplified forms. Do not add unsupported fee/charge types by disguising them as purchases, dividends or redemptions.

**How to apply:** Keep complete before-state separately for audit, but compose only changed fields over the latest source row when calculating the effective holding.
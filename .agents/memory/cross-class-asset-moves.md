---
name: Cross-class asset moves
description: Integrity rules for reclassifying a holding from one asset register to another.
---

Cross-class moves must create the destination from the source's correction-overlaid effective values and archive the source from current views in the same database transaction. Preserve tenant, owner, currency, dates, valuation, reported return, meaningful notes, and the original source evidence.

**Shared-storage exception:** PMS → Alternatives is an in-place classification change, not a create/archive transfer. Move the complete name+owner+currency statement group together, retaining every portfolio, snapshot, holding, cash-flow correction/reversal and document ID. Alternatives readers must treat those re-imported records as one investment.

**Why:** Both sections already use the same portfolio/snapshot/cash-flow storage. Copying financial rows or archiving one of the statement-group records would unnecessarily risk lost lineage or double-counted history.

**How to apply:** Review and version the group, reject an existing destination identity, change classification atomically with an actor-bound audit record, and never create purchase/sale flows. Preserve original financial fields and source provenance; use Alternatives-native returns after moving.

**Why:** A create-then-delete UI sequence can fail halfway and double-count the asset; deleting the source loses audit lineage; reading the raw imported row can discard audited corrections. The user explicitly requires all history to survive and then follow the destination section's native accounting rules.

**How to apply:** Lock by tenant and source record, reject destination duplicates, project active dated valuations and complete correction/reversal cash-flow chains into the destination's native ledgers, relink related trade evidence, then archive the source from current totals before commit. Keep original source and correction rows as immutable audit evidence. A malformed, contradictory, or ambiguous history row must roll back the whole move—never omit, invent, or double-count it.

Destination identity uniqueness must be normalized and database-enforced, not just checked before insert. Source and destination “current” status policies must also agree so a move cannot change net worth solely because the status label changes.

Jagruti Rehab Centre belongs in Private Investments, not Direct Stocks; lack of a public quote alone does not authorize moving any other investment.

**Why:** The user explicitly identified Jagruti as an unquoted private investment and approved a reviewed transfer action without changing its financial values.

**How to apply:** Keep this reclassification opt-in and specific to the approved investment. Preserve effective dated valuations and active cash flows in the destination's native history, while retaining complete original statements and correction/reversal chains as source audit evidence.

Reviewed Bank & Cash → Fixed Income transfers are only safe for a single verified dated balance with no linked statement or competing balance history. Keep the original account as audit evidence, but remove it from current and bank-only historical aggregation once the same dated value is placed in Fixed Income.

**Why:** A bank statement is a chain of cash movements, not just a deposit mark. Reclassifying a reviewed account with transaction coverage or multiple balances as one FD observation loses that evidence or double-counts it in historical totals.

**How to apply:** Require exact account-reference confirmation and owner/value/date revalidation under one transaction; reject linked histories until a dedicated history-reconciliation path can move them without inference. Block later statement imports and manual recreation against an archived account identity.
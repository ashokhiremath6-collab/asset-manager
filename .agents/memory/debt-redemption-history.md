---
name: Debt redemption history
description: Rules for recovering an exited debt fund's saved opening position after its current row has been reduced to zero.
---

An exited debt fund may use a retained correction audit's pre-redemption purchase date, units, purchase value, owner, and evidence date as saved-entry history only when the fund is now fully closed, has no recorded acquisition rows, and those retained units reconcile exactly (within storage tolerance) to its linked redemptions.

Every reviewed debt redemption must append an immutable pre-redemption register archive in the same transaction before reducing the current row. This applies to partial as well as full redemptions so a sequence of sales retains its original opening position.

**Why:** A redemption/import can reduce the current register row to zero and clear its purchase date. Without an archive, a future historical report may see only the sale and cannot safely infer the opening. Existing correction audits happened to preserve some older positions, but universal behavior cannot depend on a user having edited the holding first.

**How to apply:** Serialize the archive with holding corrections and the redemption write; retain owner, identity, purchase date, units, purchase value and evidence date. On read, require matching holding and owner, evidence before the first redemption, purchase date no later than redemption, positive saved units/value, and exact unit reconciliation. Disclose this as retained saved-register evidence, not a verified purchase ledger.
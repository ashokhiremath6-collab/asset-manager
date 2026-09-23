---
name: Debt redemption history
description: Rules for recovering an exited debt fund's saved opening position after its current row has been reduced to zero.
---

An exited debt fund may use a retained correction audit's pre-redemption purchase date, units, purchase value, owner, and evidence date as saved-entry history only when the fund is now fully closed, has no recorded acquisition rows, and those retained units reconcile exactly (within storage tolerance) to its linked redemptions.

**Why:** A redemption/import can reduce the current register row to zero and clear its purchase date even though append-only correction history still preserves the previously saved position. Ignoring that evidence incorrectly reports missing opening units; inferring an opening from the redemption alone remains unsafe.

**How to apply:** Require matching holding and owner, a retained evidence date before the first redemption, a purchase date no later than the redemption, positive saved units and purchase value, and exact unit reconciliation. Disclose this as retained saved-register evidence, not a verified purchase ledger.
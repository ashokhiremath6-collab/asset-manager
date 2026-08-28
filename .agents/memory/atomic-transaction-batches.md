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
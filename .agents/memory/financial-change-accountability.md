---
name: Financial change accountability
description: User requirement for recovering from erroneous or malicious financial changes by authorised staff.
---

The security threat model includes intentional corruption of financial records by an authorised staff member, not only stolen passwords or access from unauthorised devices.

**Why:** The user explicitly requested a transaction history that allows staff-created damage to be identified and rectified or reversed.

**How to apply:** Design attributable financial change history and controlled recovery, preserving source evidence and linked transaction batches. Activity summaries alone are not a complete recovery system. Do not claim historical before-values, tamper resistance or universal reversal support unless the underlying capture, permissions and financial adapters actually provide them.

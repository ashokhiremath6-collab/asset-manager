---
name: Financial change accountability
description: User requirement for recovering from erroneous or malicious financial changes by authorised staff.
---

The security threat model includes intentional corruption of financial records by an authorised staff member, not only stolen passwords or access from unauthorised devices.

**Why:** The user explicitly requested a transaction history that allows staff-created damage to be identified and rectified or reversed.

**How to apply:** Design attributable financial change history and controlled recovery, preserving source evidence and linked transaction batches. Activity summaries alone are not a complete recovery system. Do not claim historical before-values, tamper resistance or universal reversal support unless the underlying capture, permissions and financial adapters actually provide them.

The user selected immediate entry processing and then explicitly narrowed the request to an audit trail only. Do not introduce approval queues, save-time prompts or reversal controls under this request.

**Why:** The user said entries should happen seamlessly and there should be an audit trail only.

**How to apply:** Preserve normal entry behaviour. Distinguish action receipts from transactional before/after evidence; separately saved receipts are not atomic recovery evidence.

Historical activity must be read from durable domain evidence when available, not only newly introduced request receipts. Keep import time, trade date and subsequent holding-application time distinct; a known application actor does not establish an unknown original uploader.

**Why:** Historical contract-note actions were absent from an audit feed that showed corrections and new receipts only.

**How to apply:** Expose saved domain events without replaying writes or fabricating missing attribution.

---
name: CAS vault removal
description: Removing or replacing a vault entry must not rewrite the evidence behind imported investments.
---
Treat CAS vault deletion as removal from the vault, not deletion of immutable reconciliation evidence or reversal of investments. State this clearly in the confirmation.

**Why:** Historical holdings and reconciliation decisions depend on the original document. A different replacement PDF is new evidence, not proof of what an earlier import contained.

**How to apply:** Save replacements and remove prior entries atomically. Keep tenant/role checks on both operations. Permit an explicit re-upload to restore a removed identical document, but preserve duplicate rejection for already-visible documents, including virtual rows whose bytes come from an archive.
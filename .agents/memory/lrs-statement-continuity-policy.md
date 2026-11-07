## Stable read-time boundaries

Match older statement observations against the original persisted chain boundary, not a boundary recalculated as observations are attached.

**Why:** Attaching an earliest observation first otherwise excludes later pre-chain observations and their saved trades, making history and XIRR depend on database row order.

**How to apply:** Freeze the persisted boundary before matching; verify multiple row orders through the shared history and cash-flow consumers, without changing stored transactions.

---
name: LRS statement continuity policy
description: Future LRS statements must extend confirmed position history rather than repeatedly reset reconciliation.
---

Every newly read LRS statement must connect to the preceding confirmed account and position history. A new document is new evidence, not a new investment or permission to replace confirmed history.

**Why:** The user reported recurring reconciliation differences and lost purchase dates and assignments after newer statement imports, and required continuity on every future statement.

**How to apply:** Plan LRS imports around permanent, exact owner/account/security/native-currency identity and retained confirmed history. Repeated statement observations must not become repeated transactions. If continuity cannot be established safely, isolate the incoming exception rather than silently replacing confirmed records or forcing the user to reconcile the whole portfolio again.

Confirmed manual history remains part of a position when a later statement explicitly succeeds it. Explicit reviewed continuity takes precedence over grouping rows merely by statement date.

**Why:** A new statement must not detach confirmed purchase history or make the same position appear twice in combined returns.

**How to apply:** Use the same connected position history for individual and combined calculations. Missing or conflicting links are unavailable evidence, not permission to invent history or rewrite confirmed records.

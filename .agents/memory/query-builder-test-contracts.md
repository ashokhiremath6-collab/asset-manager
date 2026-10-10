---
name: Query-builder test contracts
description: Avoid false ledger-guard failures caused by incomplete database test doubles.
---

Database query test doubles must support both direct awaiting and further query chaining.

**Why:** A source lookup that is valid against the production query builder can fail with a TypeError against a mock that only supports ordered queries. This can mask the intended financial-history protection error and consume reconciliation time.

**How to apply:** When adding a lookup to a financial guard, test its direct-await path as well as ordered receipt reads. Run existing fast receipt checks before unnecessary database lookups. Do not weaken protection or change financial evidence to accommodate an incomplete test double.

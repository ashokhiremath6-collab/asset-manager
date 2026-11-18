---
name: Alternatives production type constraint
description: Live cash-flow types can lag development despite an empty managed publish diff.
---

Do not assume publishing fixes the Alternatives cash-flow type constraint without checking the actual production catalog.

**Why:** On 2026-11-18, production's read replica admitted only the older contribution/distribution types, rejecting principal repayments, interest and dividends. Development and the schema admitted all three, but the managed publish diff reported no changes.

**How to apply:** Compare the named constraint read-only in both environments. Do not relabel principal or income to fit older types, replay financial writes, or add production startup/build DDL. An empty publish diff means republishing alone is not a verified repair; resolve the production schema synchronization issue and then verify its catalog before asking staff to resubmit.

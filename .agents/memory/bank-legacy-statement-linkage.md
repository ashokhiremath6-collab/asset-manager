---
name: Bank legacy statement linkage
description: Safe supersession of legacy CASH holdings by reviewed bank-statement accounts.
---

Legacy CASH holdings must remain as historical evidence and disappear from the current Bank Cash view only after an explicit reviewed statement links them to a canonical account. Never infer the link from owner or bank alone because one owner may have several accounts at the same bank.

**Why:** Legacy rows lack account numbers, so broad matching can attach balances and statement history to the wrong account. The restricted bank database role also cannot read Wealth Register holding rows directly.

**How to apply:** Validate tenant, CASH bucket, owner, and bank compatibility in the normal tenant context before the bank transaction. Inside the bank transaction, attach the validated legacy ID while saving or idempotently re-confirming the statement; preserve the original holding row.
---
name: Canonical bank aggregation
description: Shared accounting source for Bank & Cash totals across wealth screens
---

All net-worth and family-wealth summaries must use the canonical latest bank-account balance projection. Converted legacy CASH holdings must be suppressed; only genuinely unconverted legacy rows may remain.

**Why:** mixing the old equity-line CASH register with canonical bank accounts made Dashboard and Family Summary show different totals for the same family scope.

**How to apply:** use the shared bank-account summary and native-currency-to-INR conversion path, filter canonical rows by entity ID, use name matching only for unconverted legacy rows, and exclude currencies whose conversion rate is unavailable.

Treat bank-statement receipts as cash movements, not investment income or profits, until supporting investment evidence establishes the breakdown. A statement generated during its final calendar day does not establish that day's end-of-day closing balance.

**Why:** fund receipts can mix returned capital and income, and same-day statements can omit later transactions. Promoting either assumption into performance reporting would manufacture financial facts.

**How to apply:** retain source narrations without inferring tax/return classifications, and require complete dated statement coverage before presenting closing-to-closing cash comparisons.
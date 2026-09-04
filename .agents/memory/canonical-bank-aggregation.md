---
name: Canonical bank aggregation
description: Shared accounting source for Bank & Cash totals across wealth screens
---

All net-worth and family-wealth summaries must use the canonical latest bank-account balance projection. Converted legacy CASH holdings must be suppressed; only genuinely unconverted legacy rows may remain.

**Why:** mixing the old equity-line CASH register with canonical bank accounts made Dashboard and Family Summary show different totals for the same family scope.

**How to apply:** use the shared bank-account summary and native-currency-to-INR conversion path, filter canonical rows by entity ID, use name matching only for unconverted legacy rows, and exclude currencies whose conversion rate is unavailable.
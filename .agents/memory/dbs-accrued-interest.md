---
name: DBS fixed-income accrued interest
description: DBS investment statement totals include a bond accrual outside the bond market-value column.
---

**Rule:** Reconcile DBS investment totals against holdings **plus separately printed fixed-income accrued interest**. The bond's current-value field alone may be lower than the statement's fixed-income section total.

**Why:** Retained DBS monthly statements can show a bond market value and an accrued-interest figure in separate columns. Imported holdings retained the market value, while the statement's fixed-income and investment totals included both. This is a real reconciliation component, not a missing bond or FX gain.

**How to apply:** Inspect the statement's fixed-income page and bank-quoted SGD currency rates when comparing native holdings with the printed SGD total. Keep accrual separately attributable to the bond and statement date; do not quietly fold it into cost, native market value, contributions, or return calculations. A value reconciliation does not prove transaction/flow completeness.
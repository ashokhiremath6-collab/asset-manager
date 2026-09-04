---
name: Alternative investment XIRR timing
description: Accounting boundary for interest, dividends, principal repayments, and terminal valuations
---

Alternative investment XIRR treats investments/contributions as outflows and interest, dividends, distributions, withdrawals, and principal repayments as inflows. An explicit investment ledger replaces any inferred opening investment.

**Why:** combining a payment with a terminal valuation dated before that payment misstates the remaining investment value and can materially distort or invalidate XIRR.

**How to apply:** choose terminal value by valuation date rather than upload time. Retain later payments in the ledger, but exclude them from XIRR until a newer statement establishes the post-payment remaining value. Keep all flow operations inside tenant database context because the ledger uses forced RLS.
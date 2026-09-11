---
name: Alternative investment XIRR timing
description: Accounting boundary for interest, dividends, principal repayments, and terminal valuations
---

Coupon-bearing LRS holdings must not silently substitute a statement-reported or purchase-to-value return when effective dated history cannot support calculated XIRR. Category totals must respect the same unavailable-history result.

**Why:** a plausible negative annualized number can otherwise appear coupon-inclusive even though coupon coverage has not been established.

**How to apply:** keep reported returns separate, expose recorded net coupon receipts and the valuation cutoff, and describe missing receipts as unknown coverage—not evidence that no coupon was due. A floating-rate reference percentage is not a projected receipt.

Alternative investment XIRR treats investments/contributions as outflows and interest, dividends, distributions, withdrawals, and principal repayments as inflows. An explicit investment ledger replaces any inferred opening investment.

**Why:** combining a payment with a terminal valuation dated before that payment misstates the remaining investment value and can materially distort or invalidate XIRR.

**How to apply:** choose terminal value by valuation date rather than upload time. Retain later payments in the ledger, but exclude them from XIRR until a newer statement establishes the post-payment remaining value. Keep all flow operations inside tenant database context because the ledger uses forced RLS.
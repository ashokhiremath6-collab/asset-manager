---
name: Valuation midnight boundary
description: INR identity-rate evidence must not invalidate the last market close during the IST/UTC date crossover.
---

For INR holdings, the identity conversion is not an independently dated market observation. Its provenance must remain compatible with the valuation's actual observation date, not advance to the current IST calendar date.

**Why:** Between midnight IST and midnight UTC, an INR identity rate stamped with the new IST date is rejected as future-dated by UTC date-only validation. This can label every otherwise valid prior-session stock close unavailable even while its numeric value and XIRR remain visible.

**How to apply:** Reproduce the IST/UTC crossover with a fixed instant when investigating all-stock unavailable marks. Keep the last completed close's real date, preserve future-date guards for genuine market and foreign-FX observations, and do not interpret this display failure as missing reconciled transactions.
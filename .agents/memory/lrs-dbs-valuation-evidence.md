---
name: LRS DBS valuation evidence
description: Evidence rules for reconciling DBS foreign portfolios without inventing currencies or daily values.
---

DBS portfolio statements are authoritative monthly evidence in their stated reference currency. Preserve each cash balance and holding in its native currency, while using the statement's reference-currency total as the exact account boundary.

**Why:** Wealth Register imports may flatten native USD, SGD, EUR, AUD, and CAD amounts into INR. Reconstructing currency from an INR conversion rate is not auditable when the source statement provides exact denominations.

**How to apply:** Use the DBS statement date, native currency, quantity, security code/ISIN, and reference-currency value. Convert the exact account boundary to INR with a dated SGD/INR rate only for reporting. Dividends, coupon interest, and bank interest retained in account cash are investment performance, not external contributions. Stock splits change quantity, not value or external flow.
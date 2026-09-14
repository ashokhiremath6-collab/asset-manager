---
name: Stock XIRR valuation parity
description: Direct-stock values and returns must share the same dated valuation
---
Bundle stock XIRR with its displayed valuation; never let a separately fetched snapshot-based return override a repriced holding.

**Why:** A stock bought at its old snapshot value displayed a current market gain but approximately zero XIRR because the performance endpoint still ended its cash flows at the old cost-valued snapshot.

**How to apply:** Use one calculation policy for Direct Stocks list and detail responses, carrying the quote observation date and current value together. No dated quote means no live-price XIRR; do not substitute today's date. Preserve explicit unavailable results rather than falling back to imported percentages. Re-read effective transactions on saved changes, and leave dedicated foreign/LRS accounting paths intact.
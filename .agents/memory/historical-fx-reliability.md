---
name: Historical FX reliability
description: Distinguish exchange-rate availability from broken financial history and retain verified historical market quotes.
---
Persist verified historical exchange-rate series independently of financial records. A temporary upstream outage must not erase previously verified dated rates.

**Why:** A failed annual USD/INR request simultaneously excluded many reconciled LRS positions after publication; subsequent requests succeeded without any financial-record changes. Position-level ledger tests alone cannot detect this external-rate failure.

**How to apply:** When many otherwise reconciled positions disappear together, inspect FX-stage diagnostics before modifying their histories. Reuse only verified on-or-before quotes within the existing seven-day limit; never substitute current rates or fabricate missing historical coverage. Test cache expiry, restart, and provider failure together.

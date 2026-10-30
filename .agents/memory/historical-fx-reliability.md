---
name: Historical FX reliability
description: Distinguish exchange-rate availability from broken financial history and retain verified historical market quotes.
---
Persist verified historical exchange-rate series independently of financial records. A temporary upstream outage must not erase previously verified dated rates.

**Why:** A failed annual USD/INR request simultaneously excluded many reconciled LRS positions after publication; subsequent requests succeeded without any financial-record changes. Position-level ledger tests alone cannot detect this external-rate failure.

**How to apply:** When many otherwise reconciled positions disappear together, inspect FX-stage diagnostics before modifying their histories. Reuse only verified on-or-before quotes within the existing seven-day limit; never substitute current rates or fabricate missing historical coverage. Test cache expiry, restart, and provider failure together.

The same evidence-retention rule applies to historical fund NAVs across fund registers and the net-worth bridge. Boundary completeness must remain visible in the final display; never subtract a partial opening subtotal from a complete closing value as if it were a genuine movement.

**Why:** The user supplied a dated fund-register valuation that disagreed with the bridge for the same date. Transient NAV failures can produce different coverage between requests, and hiding that coverage turns omissions into apparent wealth growth.

**How to apply:** Retain only validated, exact-scheme, dated public NAV evidence across instances. Do not cache failed or empty lookups as valuations. Preserve each independently supported boundary separately: a missing closing mark must not erase a verified opening (or vice versa). Keep incomplete amounts explicitly labelled and their full-class changes unavailable until coverage is complete.

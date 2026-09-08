---
name: Live equity quote overlay
description: Rules for daily persisted market-data refreshes and statement-value fallback
---
**Rule:** Portfolio-facing requests must never contact Yahoo, AMFI, Groww, or mfapi.in for prices, NAVs, FX, or performance. Use the most recent persisted daily data; if it is missing, use imported statement values or explicit unavailable fields. Explicit historical transaction-FX requests may fetch a bounded public dated series on demand; current-day rates still use the persisted daily source.

**Rule:** The only automatic provider refresh is once per business day at or after 4:15 PM Asia/Kolkata. Claim the date durably under a cross-process lock before network calls, persist successful feeds before slower enrichment, and track attempt/quote/NAV success independently.

**Why:** Provider latency and outages made ordinary page navigation slow. A durable pre-network claim prevents replica/restart retry storms, while independent completion dates avoid labeling stale data as today's close.

**Rule:** Match a stock quote to the investment's authoritative native currency. An INR-reported imported holding may use a native USD/SGD quote only when retained native-currency evidence and a verified persisted daily FX rate establish the conversion.
**Why:** Imported DBS positions can store INR reporting values alongside native currency. Applying a USD quote directly misvalues them; converting an already-INR live value again also corrupts totals.
**How to apply:** Use one shared live-valuation policy across lists, detail, Dashboard and Family Summary. INR-wrapped holdings receive native price × quantity × daily FX exactly once; ordinary native-currency holdings retain native values with a separate INR projection. Preserve acquisition basis, expose the actual FX rate/date/source, retain labelled statement fallback, and never substitute fixed rates or 1:1 for unavailable foreign FX.

**Rule:** Keep FX arithmetic limited to native value × the relevant dated rate. Portfolio currency is a display concern, not a second conversion path; round the INR result, not the native input first.
**Why:** Combining source selection, reporting wrappers and conversion creates unnecessary branches and repeat-conversion risks. Intermediate native rounding also changes INR results for fractional prices or units.

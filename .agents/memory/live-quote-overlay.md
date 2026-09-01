---
name: Live equity quote overlay
description: Rules for daily persisted market-data refreshes and statement-value fallback
---
**Rule:** Portfolio-facing requests must never contact Yahoo, AMFI, Groww, or mfapi.in for prices, NAVs, FX, or performance. Use the most recent persisted daily data; if it is missing, use imported statement values or explicit unavailable fields.

**Rule:** The only automatic provider refresh is once per business day at or after 4:15 PM Asia/Kolkata. Claim the date durably under a cross-process lock before network calls, persist successful feeds before slower enrichment, and track attempt/quote/NAV success independently.

**Why:** Provider latency and outages made ordinary page navigation slow. A durable pre-network claim prevents replica/restart retry storms, while independent completion dates avoid labeling stale data as today's close.

**Rule:** apply a quote only when its `currency` matches the portfolio's display currency (missing quote currency defaults to INR — NSE/BSE quotes omit-safe). See `usableQuotePrice` in server/routes.ts.
**Why:** Yahoo returns native exchange currency; a USD quote applied to an INR-configured portfolio misvalues the holding and the dashboard's FX conversion compounds it.
**How to apply:** New portfolio views must read persisted data only, preserve the currency guard, keep stored statement values as fallback, label cached/mixed/statement valuation sources, and never add module-load or request-time provider warmups.

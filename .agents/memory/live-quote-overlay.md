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

**Rule:** International mutual funds in LRS require a user-confirmed exact share-class mapping. Their native-currency price and every FX conversion leg must each have fresh dated provider evidence; otherwise preserve the statement value. Never route listed foreign stocks or ETFs through this fund mapping path.
**Why:** Name guessing can select the wrong share class, while missing or stale FX can make a correct native NAV materially wrong after conversion. Listed securities already have a separate working Yahoo close-price path.
**How to apply:** Fund search may contact the provider only during the explicit mapping action. Use ISIN+native currency from the broader FT/Morningstar catalog where Yahoo lacks offshore funds. If a statement supplies an ISIN, never treat the client echo or a same-currency Yahoo result as provider verification.

**Rule:** Fund mappings must survive statement replacement without crossing share classes: scope by statement ISIN first, otherwise account+confirmed alias, otherwise a uniquely resolvable confirmed alias. Re-check alias uniqueness on every latest-snapshot read.
**Why:** Snapshot holding IDs are ephemeral, while portfolio-wide name keys can apply one NAV to a second same-named share class introduced later.
**How to apply:** A changed ISIN never inherits a mapping. Identifier-less duplicate aliases disable live pricing for every ambiguous row and visibly preserve statement values. Routine views read persisted fund and FX observations, apply snapshot-residual deltas consistently, and expose mapping/source/date/fallback state.

---
name: Live equity quote overlay
description: Rules for repricing listed equity holdings with Yahoo quotes at read time
---
Yahoo quote overlays (dashboard + snapshot-holdings routes) reprice DIRECT_EQUITY/FOREIGN_STOCKS holdings as units × regularMarketPrice with a shared 24h in-memory cache.

**Rule:** apply a quote only when its `currency` matches the portfolio's display currency (missing quote currency defaults to INR — NSE/BSE quotes omit-safe). See `usableQuotePrice` in server/routes.ts.
**Why:** Yahoo returns native exchange currency; a USD quote applied to an INR-configured portfolio misvalues the holding and the dashboard's FX conversion compounds it.
**How to apply:** any new consumer of the live-quote helper must pass the portfolio currency through the same guard, keep stored statement values as fallback, and treat `-UNLISTED` ticker sentinels case-insensitively.

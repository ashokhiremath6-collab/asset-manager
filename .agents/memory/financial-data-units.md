---
name: Financial data source unit mismatches
description: Screener vs Yahoo report market figures in different units; normalize at the builder.
---

Screener.in reports **Market Cap in ₹ Crore**, while yahoo-finance2 returns market cap in
**absolute currency units** (and pence for GBp tickers). The two historicals builders
(`getScreenerHistoricals`, `getYahooHistoricals`) feed the same `ScreenerHistoricals.marketCap`
field, so a raw value is meaningless without knowing its source.

**Rule:** normalize Screener market cap to absolute units (×1e7) inside `getScreenerHistoricals`
so the field is unit-consistent regardless of source. Do NOT key normalization off currency —
Yahoo `.NS` Indian tickers also return INR but are already absolute, so a currency-based ×1e7
would double-scale them.

**Why:** caught during the /forecast market-cap addition — INFY came back as ~481,982 (Crore)
while AAPL was ~4.5e12 (absolute USD). Normalizing at the builder keeps every downstream
consumer source-agnostic.

**How to apply:** any time you surface a market/financial magnitude that can come from both
Screener and Yahoo, confirm units at the builder, not the call site.

---
name: Crore/lakh money formatting is scattered
description: Changing the Cr/L number-formatting standard requires an app-wide sweep, not just utils.ts
---

Indian compact money formatting (`₹.. Cr`, `₹.. L`, `L Cr`, `k/K Cr`) is NOT centralized. `client/src/lib/utils.ts` has `formatCurrency` / `formatMarketCap`, but ~50 pages/components define their own local `fmtCr` / `fmtAum` / inline formatters and duplicate the same logic.

**Why:** A request to change Cr/L decimal precision (e.g. whole numbers → 2 decimals) will look done after editing utils.ts but silently miss dozens of user-visible sites.

**How to apply:** When changing any Cr/L display rule, sweep the whole client, covering all these emit-styles:
- `.toFixed(0)} Cr` / `} L` / `}L Cr` / `} K Cr`
- `.toFixed(0) + " Cr"` / `+ "L Cr"`
- `toLocaleString("en-IN", { maximumFractionDigits: 0 }) ... Cr` (and bare `toLocaleString("en-IN")` with no fraction opts — defaults to 0)
- `Math.round(v)....Cr`
- inline ternaries choosing `"Cr" : "L"`
- local helpers with a `dp = 0` default (e.g. ForensicAnalysis `fmtCr`)
Foreign-currency compact (B/M/K/T), percentages, and per-unit values (NAV/price/EPS) are separate — do not touch them.

Current standard (see replit.md): plain/absolute amounts = whole numbers; anything in Cr/L compact form = exactly 2 decimals.

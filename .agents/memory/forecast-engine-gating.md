---
name: Forecast engine equity-vs-financial gating
description: Why /forecast advanced engine routing and payload must stay in lockstep with the client
---

# Forecast advanced engine — cross-file coupling

The `/forecast` advanced engine (`server/forecastEngine.ts`, driver model + valuation
triangulation + Monte Carlo + quality + backtest) is attached to the response as
`forecast.advanced` only for **non-financial** equities. Banks/NBFCs keep the legacy
`computeStockForecast` path.

**Rule:** the server's financial gate (keyword list in `buildForecastResponse`,
`server/routes.ts`) must stay in lockstep with the client's `classifyFinancialSector`
(`client/src/lib/sectorClassification.ts`) BANK + NBFC keyword sets.

**Why:** the *client* independently decides whether to render the equity UI or the
financial sector UI using its own keyword classifier. If the server attaches `advanced`
for a name the client treats as financial (or vice-versa), the advanced sections silently
never render. Hardening only one side (e.g. switching the server to structured
sector/industry signals) would *desync* the two, since `StockForecast` carries no
sector/industry field and the client stays keyword-based. Consistency between the two
beats independent "robustness."

**Also:** `AdvancedForecast` payload field names must match exactly between the engine's
emit and `ForecastTool.tsx` reads. Mismatches render as "—" with no error. Past slip:
backtest rows are `{year, predicted, actual, errorPct}` (not asOf/predictedEPS/actualEPS);
quality haircut is `confidenceHaircut` (not haircut).

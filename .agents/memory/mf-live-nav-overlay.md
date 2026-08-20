---
name: MF live NAV overlay
description: How mutual fund holdings get live prices vs static statement values
---
MF holding values are statement snapshots by default; the mf-consolidated endpoint overlays live AMFI NAVs (units × NAV) at read time. Match order: ISIN → curated scheme code (validated) → token-based name match against the full AMFI feed (mfLiveNav.ts).

**Name-matching rule:** a stale statement value always beats a wrong fund's NAV. Statement names are abbreviated free text ("Reg(G)", "Emerg", "Flexi Cap"/"Flexicap"). Matching requires strict Direct/Regular + Growth/IDCW agreement, all distinctive holding tokens contained in the scheme name (prefix match len≥3), and a UNIQUE minimal-extra-tokens winner (broader relatives like "HDFC Large and Mid Cap" contain all of "HDFC Mid Cap"'s tokens); ties stay unmatched. Curated scheme codes must pass the SAME rules — a curated mapping once pointed "Franklin Equity Advantage" at "Equity Savings" and silently repriced with the wrong NAV. Fund RENAMES (units unchanged) go in MF_NAME_ALIASES; fund MERGERS must NOT (merged units are converted, old units × new NAV is wrong). Tests: server/mfNavNameMatch.test.ts via `__testMatchSchemes`.

**Why:** User requires dynamic MF valuations; statements go stale. AMFI NAVAll is cached server-side (~hourly TTL) with ISIN + scheme-code lookup, so overlay is cheap.

**How to apply:**
- Each AMFI NAVAll line is ONE scheme option — both ISIN columns on a line share that line's NAV; indexing either ISIN is safe (growth vs IDCW are separate lines/codes).
- NAVAll has changed formats: legacy rows have 6 fields, while current rows have 8 with Plan and Option split out. Read NAV/date from the final two fields, not fixed indexes.
- Current NAVAll leaves Plan/Option blank for many legacy codes. Enrich the searchable scheme identity from AMFI's scheme-master NAV Name by exact scheme code; never infer the plan from NAV or row order.
- AMFI dates are "DD-Mon-YYYY" free text — parse before comparing, never lexically.
- Aggregate totals must stay snapshot-based and be adjusted by the live delta per repriced holding, so partial matches / AMFI outages keep snapshot residuals and stay consistent with dashboard/family-summary totals.
- Response exposes `pricedLive` count and `livePriced` per holding; client shows a "Live NAV" badge.
- Other MF consumers (buildMfFundInputs, dashboards) still read stored snapshot values — extend the same overlay pattern if those need live pricing too.

**Cold starts:** deploys/autoscale wake-ups begin with an empty AMFI cache — routes silently fall back to statement values until the feed loads (~1-2 min), which users read as "live prices reverted". Fix: startup warmup with retries (server/index.ts) + DB persistence of the last-good NAV map (`app_settings.amfi_nav_all_cache`; column is `value_json`) served as fallback when the feed fetch fails on a fresh process.

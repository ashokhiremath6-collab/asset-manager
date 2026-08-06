---
name: MF live NAV overlay
description: How mutual fund holdings get live prices vs static statement values
---
MF holding values are statement snapshots by default; the mf-consolidated endpoint overlays live AMFI NAVs (units × NAV) at read time, matching by ISIN first, then stored scheme code via company name.

**Why:** User requires dynamic MF valuations; statements go stale. AMFI NAVAll is cached server-side (~hourly TTL) with ISIN + scheme-code lookup, so overlay is cheap.

**How to apply:**
- Each AMFI NAVAll line is ONE scheme option — both ISIN columns on a line share that line's NAV; indexing either ISIN is safe (growth vs IDCW are separate lines/codes).
- AMFI dates are "DD-Mon-YYYY" free text — parse before comparing, never lexically.
- Aggregate totals must stay snapshot-based and be adjusted by the live delta per repriced holding, so partial matches / AMFI outages keep snapshot residuals and stay consistent with dashboard/family-summary totals.
- Response exposes `pricedLive` count and `livePriced` per holding; client shows a "Live NAV" badge.
- Other MF consumers (buildMfFundInputs, dashboards) still read stored snapshot values — extend the same overlay pattern if those need live pricing too.

**Cold starts:** deploys/autoscale wake-ups begin with an empty AMFI cache — routes silently fall back to statement values until the feed loads (~1-2 min), which users read as "live prices reverted". Fix: startup warmup with retries (server/index.ts) + DB persistence of the last-good NAV map (`app_settings.amfi_nav_all_cache`; column is `value_json`) served as fallback when the feed fetch fails on a fresh process.

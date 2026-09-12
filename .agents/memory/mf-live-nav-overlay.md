---
name: MF live NAV overlay
description: How mutual fund holdings get live prices vs static statement values
---
MF holding values are statement snapshots by default; portfolio views overlay the latest persisted AMFI NAVs (units × NAV) at read time. Match order: ISIN → curated scheme code (validated) → token-based name match against the full AMFI feed.

**Name-matching rule:** a stale statement value always beats a wrong fund's NAV. Statement names are abbreviated free text ("Reg(G)", "Emerg", "Flexi Cap"/"Flexicap"). Matching requires strict Direct/Regular + Growth/IDCW agreement, all distinctive holding tokens contained in the scheme name (prefix match len≥3), and a UNIQUE minimal-extra-tokens winner (broader relatives like "HDFC Large and Mid Cap" contain all of "HDFC Mid Cap"'s tokens); ties stay unmatched. Curated scheme codes must pass the SAME rules — a curated mapping once pointed "Franklin Equity Advantage" at "Equity Savings" and silently repriced with the wrong NAV. Fund RENAMES (units unchanged) go in MF_NAME_ALIASES; fund MERGERS must NOT (merged units are converted, old units × new NAV is wrong). Tests: server/mfNavNameMatch.test.ts via `__testMatchSchemes`.

**Why:** User requires dynamic MF valuations; statements go stale. AMFI NAVAll is cached server-side with ISIN + scheme-code lookup, so overlay is cheap.

**How to apply:**
- Each AMFI NAVAll line is ONE scheme option — both ISIN columns on a line share that line's NAV; indexing either ISIN is safe (growth vs IDCW are separate lines/codes).
- NAVAll has changed formats: legacy rows have 6 fields, while current rows have 8 with Plan and Option split out. Read NAV/date from the final two fields, not fixed indexes.
- Current NAVAll leaves Plan/Option blank for many legacy codes. Enrich the searchable scheme identity from AMFI's scheme-master NAV Name by exact scheme code; never infer the plan from NAV or row order.
- AMFI dates are "DD-Mon-YYYY" free text — parse before comparing, never lexically.
- AMFI NAVs are INR. Apply the live delta only to INR portfolios; a foreign-currency MF portfolio must retain its statement value or FX conversion will compound the error.
- Aggregate totals must stay snapshot-based and be adjusted by the live delta per repriced holding, so partial matches / AMFI outages keep snapshot residuals and stay consistent with dashboard/family-summary totals.
- Source counts use only positive-unit holdings as eligible; zero-unit/closed rows must not turn a fully cached portfolio into a misleading "mixed" valuation.
- Responses expose cached counts and statement fallbacks; portfolio clients show the valuation source without waiting for a provider.

**Availability rule:** portfolio routes may await the local persisted-cache read but never contact AMFI. The scheduled end-of-day job is the only automatic provider caller.
**Why:** a cold cache or AMFI outage must not delay initial portfolio, dashboard, or family-summary rendering.
**How to apply:** retain the persisted map as stale fallback, refresh it under the once-daily cross-process job, and report statement values explicitly when no safe NAV match exists.

**Return-display rule:** Repricing must also refresh dependent gain percentages from the effective cost and value. Preserve the statement evidence rather than repairing imported percentages in place.
**Why:** Imported percentages may be both stale and differently scaled; combining one with a current rupee gain can show opposite signs. Holding-period gain is also distinct from annualised XIRR.
**How to apply:** Use the same valuation basis for gain amount and percentage; zero or missing cost cannot support a percentage. Never reinterpret a stored percentage as a substitute for missing cost.

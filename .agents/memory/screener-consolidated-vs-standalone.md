---
name: Screener consolidated vs standalone freshness
description: Why getScreenerHistoricals must prefer standalone when consolidated is stale
---
When scraping Screener.in company financials, do NOT blindly prefer the `/consolidated/` page. Some companies stop publishing consolidated statements (often after losing/merging subsidiaries) while keeping their **standalone** statements current. Screener still serves the old consolidated page with stale years.

**Rule:** Fetch consolidated first; if its latest fiscal year is stale (older than last calendar year), also fetch the standalone page and use whichever has the later last FY. Only fall back unconditionally when consolidated has zero data rows.

**Why:** ASI Industries (Screener slug `ASOCSTONE`, NSE `ASIINDS`) showed 4-year-old data: consolidated ended Mar 2022 but standalone was current through Mar 2026. The old logic only fell back to standalone when consolidated had *zero* years, so non-empty-but-stale consolidated data was shown as current.

**How to apply:** The freshness comparison lives in getScreenerHistoricals' page-selection block. The extra standalone fetch only fires when consolidated looks stale, so the common fresh case stays a single request. Note: the NSE ticker (ASIINDS) is NOT the Screener slug (ASOCSTONE), and Yahoo had no quote for ASIINDS — Screener standalone was the only fresh source.

Quote-only lookups also need a standalone fallback when consolidated HTML contains a ratios container but no positive price or explicit observation date.

**Why:** Some numeric BSE pages serve an apparently valid consolidated page containing empty ratio placeholders; checking only HTTP success or container existence accepts it and misses the usable standalone price.

**How to apply:** Validate price and observation-date evidence before accepting the page. A quote lookup need not fetch a second page merely to fill unrelated financial ratios.

---
name: Screener company "About"/Key Points scraping + slug resolution
description: Where the company writeup lives in Screener HTML and how tickers resolve to Screener slugs.
---

**About / Key Points location:** On a Screener company page the writeup lives inside
`<div class="company-profile">`: the short description is in a `...about` div, the
longer commentary in a `...commentary` div. Each contains a `<p>` with `<sup><a>`
citation superscripts that must be stripped. The FULL "Key Points" (the long version
the user may paste) comes from a separate "Read More" modal endpoint
`/wiki/company/{id}/commentary/v2/` which requires login (returns 0 bytes
unauthenticated) — only the inline first portion is freely scrapeable.

**Why it matters:** "I don't see a writeup about the company" means the About section,
not a forecast failure. The forecast numbers can be correct while the profile text is
simply absent from the UI.

**Slug resolution:** A bare name/ticker like `NSDL` 404s on
`screener.in/company/NSDL/`. Screener uses numeric slugs (NSDL = `544467`). Resolve via
`https://www.screener.in/api/company/search/?q=<name>` → returns `url:
/company/<slug>/consolidated/`. The codebase already does this through
`searchScreenerSlug`; pass the resolved slug to `getScreenerHistoricals`, never the raw
user string.

**How to apply:** When adding company-profile/qualitative fields, scrape from the
already-fetched Screener HTML in getScreenerHistoricals (no extra request) and also
populate the foreign path from Yahoo `assetProfile.longBusinessSummary` — including the
sparse-history partial-return branch, which is easy to forget.

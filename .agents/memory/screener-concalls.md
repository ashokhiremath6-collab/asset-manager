---
name: Screener concalls scraping
description: How Screener.in exposes concall (investor call) documents and what is/isn't fetchable without login.
---

Screener's Documents tab lists concalls in a `<div class="documents concalls">` block
containing a `<ul class="list-links">`; each `<li>` has a date div (class `...nowrap`,
e.g. "Apr 2026") plus links: Transcript & PPT are direct public BSE PDF URLs
(`bseindia.com/stockinfo/AnnPdfOpen.aspx?Pname=...`), Recording is a YouTube URL, and
AI Summary is a `<button data-url="/concalls/summary/<id>/">`.

**Key gotcha:** the AI Summary endpoint (`/concalls/summary/<id>/`) is **login-gated** —
fetching it unauthenticated returns Screener's "Register" page (HTTP 200 but no summary
content). So AI summaries must be surfaced as an outbound link, not fetched/rendered.

**Why:** Transcript/PPT/Recording are external links Screener embeds, so they work
without a session; the AI summary is Screener's own gated content.

**How to apply:** When scraping concalls, treat Transcript/PPT/REC as usable data and
AI Summary only as a link to `https://www.screener.in/concalls/summary/<id>/`. Concalls
are Indian-only (Screener) — return [] for foreign tickers. Use the same resilient fetch
(retry 429/5xx/timeout, bail only on 404) and fresher-standalone selection as other
Screener fetchers.

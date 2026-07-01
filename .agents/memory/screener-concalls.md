---
name: Screener concalls scraping
description: How Screener.in exposes concall (investor call) documents and what is/isn't fetchable without login.
---

Screener's Documents tab lists concalls in a `<div class="documents concalls">` block
containing a `<ul class="list-links">`; each `<li>` has a date div (class `...nowrap`,
e.g. "Apr 2026") plus links: Transcript & PPT are direct public BSE PDF URLs
(`bseindia.com/stockinfo/AnnPdfOpen.aspx?Pname=...`), Recording is a YouTube URL, and
AI Summary is a `<button data-url="/concalls/summary/<id>/">`.

**Key gotcha:** Screener's own AI Summary endpoint (`/concalls/summary/<id>/`) is
**login-gated** — fetching it unauthenticated returns Screener's "Register" page (HTTP 200
but no content). Do NOT scrape it.

**Decision (current):** AI Summary is generated **in-app** by Claude from the Transcript
PDF, not linked out to Screener. Flow: fetch the BSE-hosted transcript PDF through the
SSRF-safe exchange fetcher → extract text → Claude structured summary. The badge is gated
on `transcriptUrl` (no transcript ⇒ no summary), and the scraped `aiSummaryUrl` field is
no longer surfaced in the UI.
**Why:** Screener's summary is gated and can't be fetched server-side; generating our own
gives a first-class in-app experience and keeps concall data as public/global reference
data (login-gated, no tenant layer).

**How to apply:** When scraping concalls, treat Transcript/PPT/REC as usable data. Only
fetch exchange PDFs (BSE/NSE) through the host-allowlisted, redirect-revalidating,
size-capped fetcher — never fetch arbitrary URLs from scraped fields. Concalls are
Indian-only (Screener) — return [] for foreign tickers. Use the same resilient fetch
(retry 429/5xx/timeout, bail only on 404) and fresher-standalone selection as other
Screener fetchers.

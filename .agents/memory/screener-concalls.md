---
name: Screener concalls scraping
description: How Screener.in exposes concall (investor call) documents and what is/isn't fetchable without login.
---

Screener's Documents tab lists concalls in a `<div class="documents concalls">` block
containing a `<ul class="list-links">`; each `<li>` has a date div (class `...nowrap`,
e.g. "Apr 2026") plus links: Transcript & PPT are direct public BSE PDF URLs
(`bseindia.com/stockinfo/AnnPdfOpen.aspx?Pname=...`), Recording is a YouTube URL, and
AI Summary is a `<button data-url="/concalls/summary/<id>/">`.

**Key gotcha:** Screener's AI Summary endpoint (`/concalls/summary/<id>/`) is
**login-gated** — fetched unauthenticated it returns Screener's "Register" page (HTTP 200,
no `<article>`). It DOES return a rich structured `<article>` summary when fetched WITH a
logged-in Screener session cookie.

**BSE is a dead end for server-side transcript fetches:** BSE blocks all server-side
transcript PDF downloads (returns decoy HTML, not the PDF). Transcript/PPT/REC links only
work in the user's own browser — link out, never fetch them server-side.

**Decision (current):** In-app concall summary uses **auto-first, upload fallback**:
1. Auto: fetch the Screener `/concalls/summary/<id>/` page server-side WITH the
   `SCREENER_SESSION_COOKIE` secret (bare `sessionid` value works), detect gated/empty via
   presence of `<article>`, convert HTML→MiniMarkdown, cache 6h.
2. Fallback: if Screener has no summary or is gated, the user uploads the transcript PDF
   which is summarized by Claude (pdf-parse → claude-sonnet). Transcript/PPT/REC badges
   just open the exchange/Screener URL in a new tab.
**Why:** Screener's own summary is the best auto source (Screener already generated it) and
BSE can't be fetched server-side, so the only server-side auto path is Screener-with-cookie;
Claude-on-upload covers the gap. Concall data stays public/global reference (auth-gated
routes, no tenant layer).

**How to apply:** Auto summary URL must pass a strict SSRF allowlist
(`https www.screener.in /concalls/summary/\d+/`). Concalls are Indian-only (Screener) —
return [] for foreign tickers. Use the same resilient fetch (retry 429/5xx/timeout, bail
only on 404) and fresher-standalone selection as other Screener fetchers.

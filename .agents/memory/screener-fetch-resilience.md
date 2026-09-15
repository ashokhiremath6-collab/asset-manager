---
name: Screener fetch resilience
description: Why getScreenerHistoricals retries transient failures instead of returning empty
---
External data-source single-fetch failures must NOT surface to the user as a definitive "Company Not Found".

**Rule:** When fetching a company/profile page from an external source (Screener.in, etc.), retry transient failures (HTTP 429, 5xx, network/connect timeouts) with backoff before giving up. Bail immediately only on 404 (definitive not-found).

**Why:** ANTELOPUS (a real, fully-populated company) intermittently showed "Company Not Found" on /forecast. Root cause: getScreenerHistoricals fetched the page with no retry; a single Screener rate-limit (429) or connect-timeout returned empty HTML, which the route reported as company-not-found. The slug resolution and parsing were fine — only the network call was flaky. This environment exhibits frequent external-API flakiness (mfapi.in connect-timeouts appear in boot logs too).

**How to apply:** Any new external-fetch helper whose empty result is interpreted downstream as "does not exist" needs the same transient-retry/definitive-404 distinction.

End-of-day quote collection must bypass research-page caches, use a bounded request time, and retain provider plus observation time in the persisted quote.

**Why:** A cached intraday research response can otherwise be mislabeled as the closing price, and provider provenance disappears after restart unless it is serialized with the quote.

**How to apply:** Screener may be primary for approved Indian listed identities, with Yahoo as failure fallback; normal page requests must continue reading only the persisted snapshot.

For some BSE securities, alpha and numeric quote identifiers are not interchangeable across providers. Kothari Fermentation and Sealmatic showed materially stale Yahoo prices under numeric BSE records while Screener's numeric slugs were current.

**Why:** Treating provider aliases as equivalent can silently persist a plausible but wrong valuation.

**How to apply:** Verify both identity and current price when selecting a BSE identifier. Prefer the exact Screener slug for Screener-primary collection, even when it is numeric, and retain the provider provenance.

Validate price fallback with a full-sized stock universe and the affected stock at the end, not only a singleton provider probe.

**Why:** A real Astec-only Screener call succeeded quickly while production never reached Astec. Queue capacity and database checkpoints, rather than provider availability, kept the stale tail unattempted.

**How to apply:** Include Yahoo failure, already-current cached quotes, stale tail positions, and persistence callbacks in the same regression. Also test the worker entry point with portfolio reads unavailable: even a full-universe collector test misses database preflight failures before the collector starts. Provider success alone does not establish production refresh success.

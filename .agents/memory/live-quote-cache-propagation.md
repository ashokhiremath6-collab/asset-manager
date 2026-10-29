---
name: Quote cache propagation
description: Durable rules for persisted market-price caches across autoscale instances and Indian security resolution.
---

## Freshness is evidence, not an attempt timestamp

An approved symbol mapping being published does not prove a quote was collected. Investigate the expected-symbol list and persisted dated quote separately; a lower persisted resolver version can intentionally mean an incomplete upgrade rather than an old deployment.

**Why:** Carborundum's corrected symbol was live and expected, but refresh timeouts left no quote. Mistaking the pending marker for an unpublished patch would have prompted another ineffective publish.

**How to apply:** Verify the serving build before recommending republishing. Independent chart fallbacks must preserve exact symbol/currency checks, completed-session dates, bounded concurrency, and fenced persistence; never fill a missing close from an undated spot price.

A refresh attempt must not certify all prices as current. Keep provider observation dates separate from refresh timestamps, retain a visible stale/statement distinction, and never overwrite statement evidence merely to propagate a market quote.

Provider preference applies only within the same dated close. An older Screener close must not displace a newer Yahoo fallback, either during collection or when reloading another instance's persisted cache.

**Why:** A completed-looking daily cache still contained week-old prices while the Promoter register displayed copied prices without their dates. Claiming the day's attempt before network work then suppressed recovery for the remainder of the day.

**How to apply:** Use a durable retry cooldown rather than a once-per-day failure lockout, assess completion from individual quote dates, and merge the latest persisted quotes after taking the refresh lock. Bound holdings-read concurrency so refreshing does not exhaust the database pool. Feed corrected quantities into a shared read-time valuation policy for lists and totals. Do not label a fetched Screener page as today's close unless the page supplies the close date. A shared stock/FX feed health indicator is not proof that every portfolio, NAV, or statement-only asset is current; disclose that scope and preserve each asset's own dated evidence.

Treat quote collection and quote consumption as separate failure points. A successful durable refresh is not immediately visible on every autoscale instance if each process retains its own in-memory copy. Quote collection must also wait for holdings-derived company ticker seeding.

Historical valuation must reuse the approved identity directory used for current prices, without rewriting transaction identities.

Do not interpret a failed chart lookup as missing price history until the provider symbol itself is checked. BSE numeric codes are not always valid Yahoo chart symbols, and a non-empty truncated broker ticker can prevent ISIN fallback.

**Why:** A 2026-09-21 read-only check returned 404 for `543782.BO` but valid dated INR closes for `SEALMATIC.BO`; `CHOLAMANDALA.NS` likewise failed while `CHOLAHLDNG.NS` returned prices. Wider date ranges cannot repair invalid symbols.

**How to apply:** Verify provider responses and exact security identity before approving mapping corrections. Distinguish a symbol-resolution failure from a genuinely empty historical series, and never select a similarly named issuer merely because its quote works.

**Why:** Imported holdings can have blank ticker fields while current prices work through curated directory mappings. A historical reader that looks only at imported ticker/ISIN fields can therefore show every past value as unavailable even though the provider has those prices.

**How to apply:** Resolve approved listings before historical fetching, keep unlisted identities blocked, and verify at least one actual provider response for an identifier-poor holding as well as a non-trading date. Mocked quantity tests alone do not establish working price retrieval.

**Why:** A production screenshot taken seconds after a cache rebuild showed a mixture of old and new pricing because the serving instance still held the previous cache. The refresh also raced ahead of company seeding, omitting valid Indian symbols whose holdings had no explicit ticker. DBS equity imports can retain the authoritative ISIN only in their evidence JSON, and a listed canonical record may exist without a provider ticker; stopping at either shape silently omits a valid quote. A resolver upgrade was once marked complete while merely claiming the attempt; the process stopped during the long fetch, leaving newly resolvable stocks unpriced with no retry. Even after limiting collection to current holdings, a Screener-first crawl could outlive the serving instance before any Yahoo fallbacks were persisted. A later refresh still stalled because a 25-symbol Yahoo batch timed out and a provider's advisory timeout did not guarantee its promise would settle. Yahoo can also return a successful batch response that silently omits valid symbols.

**How to apply:** Keep cross-instance reload latency short, await company seeding before collecting symbols, and prefer verified ticker/ISIN mappings over imported names. Read source-specific evidence ISINs as well as top-level columns. A canonical `private`/`unresolved` identity must fail closed, but a `listed` identity missing its provider ticker may continue to the curated fallback. For obsolete issuer names after a merger, require owner confirmation and a date guard; never reprice genuine pre-merger history as the successor security. Collect only current positions. Fetch small Yahoo batches concurrently under hard application-level timeouts, then individually retry every requested symbol absent from a successful batch response. Under the Screener deadline, fill still-missing Indian quotes before refining symbols already priced by Yahoo; otherwise a broad Yahoo timeout can let optional early-symbol refinements starve valid later holdings. Let Screener authoritatively override Indian quotes within both per-request and global hard deadlines; a provider's timeout option alone is not a persistence guarantee. No batch or issuer page may block saving successful fallbacks for the rest. Persist quotes for already-approved holdings before slower unresolved-name discovery, so one difficult issuer cannot delay the rest of the portfolio. When resolver semantics change, version the durable cache and allow one lock-protected refresh immediately—even outside the normal business-day window—otherwise newly recognized symbols remain absent until the next scheduled close. During the pre-fetch attempt claim, retain the prior resolver version; only persist the new version after the fetch returns, so an interrupted process retries on the next instance. Older rolling-deploy instances must treat newer cache versions as compatible, not overwrite them. Diagnose collection and overlay separately.

For exchange symbol renames, test the provider's *quote* endpoint and Screener's company slug separately from historical charts. A chart may keep pre/post-rename history while an old quote symbol freezes and an old Screener URL returns 404.

**Why:** A renamed Indian listing retained its identity and historical chart but the legacy Yahoo quote stopped updating; the matching Screener page was available under the new symbol.

**How to apply:** Verify continuity with an exchange notice and the holding's ISIN, then use an exact curated symbol correction for existing canonical rows rather than trusting a name match, copying an old price forward, or changing imported transactions. Compare provider observation dates; a rounded Screener display is not necessarily a more precise closing price than Yahoo.
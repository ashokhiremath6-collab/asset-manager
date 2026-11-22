---
name: Dashboard performance
description: Non-obvious performance constraints for dashboard data loading after audited holding corrections.
---

Manually requested historical bridge calculations must not share the background refresh cancellation deadline.

**Why:** The workspace updater's 20-second timeout repeatedly cancelled 33–50-second bridge reads, even while the server later logged HTTP 200. Keeping the transport alive alone did not prevent this client-side cancellation loop.

**How to apply:** Mark manual reports separately from automatic source refreshes. Mark them stale without recalculating or cancelling them; explicit calculation updates the report. Clear retained manual reports on identity/workspace changes and cancel them at session cleanup.

Slow Dashboard Bridge delivery needs progress before the completed financial report.

**Why:** Production bridge requests logged successful server responses after 30–51 seconds while the browser reported failure. Published request timeouts can precede completion; server HTTP 200 alone does not prove browser delivery.

**How to apply:** Keep opt-in streamed bridge transport compatible with ordinary JSON callers. Progress is never a partial report. Preserve explicit failures, end streams on completion/disconnect, and never solve a transport problem by rewriting financial data.

Load independent dated asset histories with bounded concurrency, but apply their report connectors sequentially in the established order.

**Why:** Serial asset reads add their database and market-data waits together. The connectors mutate a shared report, so parallelizing the connectors themselves risks lost rows or inconsistent aggregates.

**How to apply:** Parallelize only independent readers, limit pressure on tenant connection pools, preserve all reader arguments and scope, and propagate source failures without publishing partial history. Production completion logs do not establish browser end-to-end latency.

Dashboard loading must batch holding-correction overlays by tenant and family and run independent source reads concurrently. Do not query corrections once per portfolio, asset bucket, or holding.

**Why:** With a real 250+ holding workspace, serial correction/source reads pushed the dashboard endpoint to roughly 31–32 seconds, while an empty workspace returned in milliseconds.

**How to apply:** Preserve tenant and entity-scope validation before cache access. Cache keys must include tenant and canonical scope, remain bounded, and use a very short TTL so corrections become visible promptly. Keep phase timing logs around bulk load, corrections, market overlays, and aggregation.

Related LRS views should share an unfiltered authoritative read and apply their own scope afterwards. Batch historical snapshot reads without discarding older owner slices. Any short-lived shared read must use durable workspace revisions as well as local write invalidation.

**Why:** On a populated family workspace, independently rebuilding LRS holdings and the headline each took roughly six to seven seconds. An empty development workspace hides that cost. Process-local invalidation alone cannot cover edits served by another autoscale instance.

**How to apply:** Resolve membership first, isolate cached data by tenant and user, and retain the existing snapshot-selection and financial evidence policies. A write must prevent pre-write in-flight reads from repopulating the cache. Give consumers independent row copies, and never cache a failed read as an empty portfolio.

Keep LRS statement-date discovery off the initial holdings load. A collapsed disclosure still mounts its React content; gate the read on the active panel without discarding dates or completed results.

**Why:** The closed history panel was adding a database request during the same initial load as the authoritative holdings. Unmounting on tab changes would instead discard a reviewed comparison.

**How to apply:** Overlap the established closing-quote and security-directory reads with the tenant register, rather than bypassing their validity checks. Keep empty and history-only snapshot evidence for the existing owner selector; use correlated phase timings to diagnose remaining live latency before changing the financial data path.

Public market-cache display reads must not make every wealth page wait behind the same slow persisted-cache reload. Financial import/review reads retain their awaited-read contract.

**Why:** Production timings showed a roughly 20-second dashboard request spending 16 seconds in market overlays while the shared NAV cache database reads repeatedly timed out. Increasing cache freshness polling alone can worsen availability when every page joins the slow reload.

**How to apply:** Use the dated last-good NAV snapshot for display while reloading in the background, share one in-flight reload, and bound the cold display wait. Preserve real NAV dates, stale-value warnings and statement fallback; never manufacture current values. Do not extend this display-only behavior to signed reviews or financial writes.

The same warm-cache rule applies to persisted equity and FX quotes, but display mode must be explicit; ordinary review/history and scheduler readers retain their awaited initialization contract.

**Why:** Production Dashboard reads spent 12–18 seconds in market overlays while the shared persisted quote loader was awaited by page reads despite already-loaded prices.

**How to apply:** Reuse the loader's single-flight refresh, return only existing dated completed-close quotes for warm displays, and preserve cold initialization and strict financial-read semantics. This identifies a measured bottleneck, not proof that every slow page shares the same cause.

Connection retention must exceed routine polling intervals, and populated-route tests must measure source-query fan-out rather than trusting an empty development database.

**Why:** A short idle lifetime discarded public-cache connections between polls, while per-portfolio/per-statement fund reads could enqueue dozens of queries per navigation. Cache-only unit tests did not expose the latter.

**How to apply:** Retain bounded pools across scheduled polls without increasing pool limits; let idle CLI sockets exit. Distinguish acquisition wait from execution in sanitized diagnostics. Test synthetic family-sized portfolios with saved history and corrections, cross-tenant isolation, and stalled cache reloads. Batch source reads while retaining each row's statement date before newest-per-owner selection.

Prune obsolete Direct Stocks snapshot requests before changing financial enrichment. Keep enrichment on the existing selected-snapshot path rather than creating a second valuation/XIRR implementation.

**Why:** A faster reader can silently lose approved cost projections, demerger dates, category ownership or removal boundaries if it substitutes raw holdings for the established display path.

**How to apply:** Select owner-complete snapshots from effective ownership metadata, retaining removal markers as owner-consuming evidence. Keep both full-reference and selected-scope slices for ambiguity checks. Batched history reads must preserve the original storage projections and statement ordering.
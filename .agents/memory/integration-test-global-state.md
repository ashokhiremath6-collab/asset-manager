---
name: Integration test global state
description: Process isolation does not isolate shared database feed caches during API tests.
---

Treat database-backed global feed caches as shared with other test processes and the running development app, even when each test has its own synthetic tenant.

**Why:** A real-API fixture passed its valuation assertions but failed during dependent-row cleanup. Its synthetic global quotes remained visible because cache restoration came after that cleanup. Process-local backup state then disappeared when the test exited; a clean tenant alone would not have restored the feed.

**How to apply:** Prefer injected fixture feed readers when practical. If a test must replace a global feed, coordinate exclusive access, preserve a recoverable original, and restore it in an outer `finally` independent of tenant cleanup. Verify both fixture-row removal and global-state restoration. Never invent replacement market data when an original backup is unavailable.

For dated-FX HTTP fixtures, mocking global fetch does not isolate rates: an unexpired durable annual cache is read before the network and may lack the fixture's date.

**Why:** A history-conflict integration check returned an exchange-rate-unavailable response even with a valid network mock, because a different saved annual window took precedence.

**How to apply:** Clear the process-local dated-FX cache, seed only that local cache through the rate reader's injected fetcher (which bypasses durable persistence), and clear it in `finally`. Do not persist synthetic rates or delete real cached rates to make a test pass.

Completed-close valuation fixtures must use a fixed clock and genuine completed-session evidence, including the close provenance and matching dated FX.

**Why:** Fixtures written for intraday valuation can look like broken financial calculations after the approved end-of-day policy starts correctly rejecting them. US close dates, the Indian reporting day and FX sessions need not be the same day; yesterday's bank statement is not a current-day balance.

**How to apply:** Keep fixture quotes process-local, choose explicit completed trading dates, seed historical FX locally for every required boundary, and retain exact totals and cross-consumer parity assertions. Do not accept intraday prices or relabel statement dates merely to make old tests pass.
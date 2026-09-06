---
name: Quote cache propagation
description: Durable rules for persisted market-price caches across autoscale instances and Indian security resolution.
---

Treat quote collection and quote consumption as separate failure points. A successful durable refresh is not immediately visible on every autoscale instance if each process retains its own in-memory copy. Quote collection must also wait for holdings-derived company ticker seeding.

**Why:** A production screenshot taken seconds after a cache rebuild showed a mixture of old and new pricing because the serving instance still held the previous cache. The refresh also raced ahead of company seeding, omitting valid Indian symbols whose holdings had no explicit ticker. Several rows carried authoritative ISINs that were not yet mapped.

**How to apply:** Keep cross-instance reload latency short, await company seeding before collecting symbols, and prefer verified ticker/ISIN mappings over imported names. When resolver semantics change, version the durable cache and allow one lock-protected refresh immediately—even outside the normal business-day window—otherwise newly recognized symbols remain absent until the next scheduled close. Older rolling-deploy instances must treat newer cache versions as compatible, not overwrite them. Diagnose collection and overlay separately.
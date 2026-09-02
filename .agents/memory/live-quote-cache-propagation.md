---
name: Quote cache propagation
description: Durable rules for persisted market-price caches across autoscale instances and Indian security resolution.
---

Treat quote collection and quote consumption as separate failure points. A successful durable refresh is not immediately visible on every autoscale instance if each process retains its own in-memory copy.

**Why:** A production screenshot taken seconds after a cache rebuild showed a mixture of old and new pricing because the serving instance still held the previous cache. Several Indian rows also relied on company-name aliases despite carrying authoritative ISINs.

**How to apply:** Keep cross-instance reload latency short, force a cache rebuild when resolver semantics change, and prefer verified ticker/ISIN mappings over imported company names. Diagnose collection and row overlay separately.
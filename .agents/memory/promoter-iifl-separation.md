---
name: Promoter and IIFL separation
description: Domain boundary between Promoter Investments and IIFL despite legacy shared storage.
---

Treat Promoter Investments and IIFL as completely independent asset classes. Never combine their values, performance, historical coverage, exclusions, labels, warnings, or user-facing terminology.

**Why:** The user explicitly confirmed that Promoter holdings have nothing to do with IIFL. Their use of a shared generic storage table is an implementation detail, not a domain relationship.

**How to apply:** Filter and validate the exact bucket at every read/write boundary. Build separate report contributions and unresolved-coverage rows. A change for one class must not alter or imply support for the other.
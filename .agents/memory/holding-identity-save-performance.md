---
name: Holding identity save performance
description: Batch collision checks without bypassing corrected identity evidence or tenant locks
---

Identity collision checks must gather latest holdings in a bounded number of database queries, then compare effective corrected identities, including identifiers retained in raw statement evidence.

**Why:** Checking every fund portfolio sequentially while holding the shared identity-write lock made individual stock identity saves slow and serialized other saves behind unrelated portfolio reads. Filtering only uncorrected ISIN columns would be faster but miss legitimate collisions.

**How to apply:** Preserve tenant scope, latest-snapshot ordering, correction overlays and the shared write lock when optimizing these checks. Bound lock waits with transaction-local settings. Treat a lost save response as an unknown outcome, not proof of failure, and never automatically replay writes.
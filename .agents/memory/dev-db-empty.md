---
name: Dev DB is nearly empty
description: Development database has almost no portfolio/entity data; real data lives in production.
---
The development database contains users, tenants, and family-group definitions but ~0 entities and ~1 portfolio. The real portfolio data lives only in the production database.

**Why:** Scripted checks or tests that compare live totals pass vacuously in dev unless they seed their own fixture (see `scripts/verifyFamilyGroupTotals.ts`, which self-seeds and cleans up).

**How to apply:** Any data-dependent verification must either seed a deterministic fixture in dev or run read-only against production; never conclude "totals match" from an empty dev DB.

Keep production diagnostic exports narrowly projected and bounded; check result size before aggregating whole records into one JSON cell.

**Why:** The SQL tool can replace an oversized cell with an output-truncated marker at 1 MiB, leaving no parseable JSON. Trade audit text can dominate an otherwise modest row count.

**How to apply:** Select only fields needed for the diagnosis and exclude large source text when it is not evidence for the question. Preserve the full relevant correction and historical-link graph; filtering only by current names can omit predecessor identities. Keep temporary financial extracts outside the repository and delete them afterward.

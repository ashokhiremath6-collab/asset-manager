---
name: Dev DB is nearly empty
description: Development database has almost no portfolio/entity data; real data lives in production.
---
The development database contains users, tenants, and family-group definitions but ~0 entities and ~1 portfolio. The real portfolio data lives only in the production database.

**Why:** Scripted checks or tests that compare live totals pass vacuously in dev unless they seed their own fixture (see `scripts/verifyFamilyGroupTotals.ts`, which self-seeds and cleans up).

**How to apply:** Any data-dependent verification must either seed a deterministic fixture in dev or run read-only against production; never conclude "totals match" from an empty dev DB.

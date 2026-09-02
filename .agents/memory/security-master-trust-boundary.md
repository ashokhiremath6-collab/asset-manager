---
name: Security-master trust boundary
description: Durable rules for global stock identity mappings and tenant-imported holding data.
---

Global security identities and aliases may be created only from curated or system-admin-approved sources. Tenant-imported holding names, ISINs, and tickers may link to an approved identity, but must never create or mutate global reference data.

**Why:** A global alias or ticker inferred from one tenant's import can silently affect pricing for every other tenant. Persistence would make that corruption durable across deployments and code rollbacks.

**How to apply:** Resolve holdings by persisted security ID, then approved ISIN, exact unique provider ticker, or approved alias. Leave unknown or ambiguous rows unlinked and statement-priced. Keep backfills idempotent, advisory-locked, and off request paths.
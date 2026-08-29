---
name: Dashboard performance
description: Non-obvious performance constraints for dashboard data loading after audited holding corrections.
---

Dashboard loading must batch holding-correction overlays by tenant and family and run independent source reads concurrently. Do not query corrections once per portfolio, asset bucket, or holding.

**Why:** With a real 250+ holding workspace, serial correction/source reads pushed the dashboard endpoint to roughly 31–32 seconds, while an empty workspace returned in milliseconds.

**How to apply:** Preserve tenant and entity-scope validation before cache access. Cache keys must include tenant and canonical scope, remain bounded, and use a very short TTL so corrections become visible promptly. Keep phase timing logs around bulk load, corrections, market overlays, and aggregation.
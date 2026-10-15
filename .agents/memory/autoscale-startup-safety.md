---
name: Autoscale startup safety
description: Keep production autoscale startup fast and free of database DDL.
---

Production startup must launch the web server directly. Database schema, RLS, roles, and trigger setup belong in development before publishing or in an explicit maintenance step, never in the runtime start command.

**Why:** Autoscale health checks begin before long database setup finishes. Reapplying policies and roles delayed the listening port for roughly 30 seconds, causing repeated 500 health checks, stuck promotion, and cold-start outages.

**How to apply:** Keep production start limited to the built server process. Preserve security setup as explicit scripts and validate the development-to-production schema diff before publishing.

Startup and SPA fallbacks must distinguish document navigation from build-asset requests.

**Why:** A mobile page appeared completely unstyled while the current production CSS later served normally. Startup HTML and SPA fallback HTML were both reachable through stylesheet URLs, a cold-start/publish-transition hazard.

**How to apply:** Return non-cacheable temporary errors for asset/API requests during initialization, never successful loading HTML. Missing old build assets must return non-cacheable 404s rather than the SPA entry page. Cache fingerprinted assets, not entry HTML. A successful current CSS fetch does not prove what an earlier browser received.
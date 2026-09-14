---
name: Diagnostic logging boundaries
description: Request correlation and privacy rules for debugging production failures
---
Use correlated structured diagnostics, never raw request/response bodies or upstream error messages.

**Why:** Portfolio answers and API response payloads contain private financial records. Generic exception names also hide SDK transport errors, and minified production locations alone are poor debugging evidence.

**How to apply:** Preserve server-generated request IDs through asynchronous work, log stage timings and bounded error causes, recognize real SDK classes, and retain server-only source maps for useful production locations. No logging tables or public log-reading endpoints are needed; use deployment logs. Other legacy module log statements are not automatically sanitized by this logger.
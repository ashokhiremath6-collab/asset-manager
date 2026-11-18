---
name: Restricted investor presentation
description: Product requirement for familiar main-app presentation with owner-restricted read-only data.
---

Restricted investors should receive the main app's investment presentation, filtered to the permitted asset owner, rather than a separately simplified interface that drops fields.

**Why:** The user explicitly requested the filtered main-app version after the separate portal omitted a dashboard and per-unit prices.

**How to apply:** Reuse shared main-app display components and preserve available quantities, prices, dates and gains. Enforce exact ownership on the server, not just through the sidebar. Shared rendering does not justify opening workspace-wide APIs. Be explicit about tools or historical evidence that are not available in restricted mode; never claim complete main-app parity from shared table styling alone.

---
name: Browser tests on Replit Nix
description: Environment constraints for reliable Playwright browser and keyboard-interaction tests.
---

Use the Nix-packaged Chromium executable explicitly for Playwright. In keyboard tests, anchor focus on a known fixture element before pressing Tab instead of assuming the first page-wide tab stop.

**Why:** Playwright's downloaded Chromium can fail to launch because its expected Linux shared libraries are absent in Replit's Nix environment. Replit development overlays can also add focusable controls to the global tab order.

**How to apply:** Keep Chromium in the project's Nix dependencies, resolve that executable in the browser-test configuration, and test keyboard transitions relative to fixture-owned controls.

Mutation fixtures must use the same query client as the application when production components import its shared client.

**Why:** An independent fixture client makes saves appear successful while invalidating an unused cache. This hides post-save refresh behavior. Reloading before the next interaction also masks stuck overlays and stale data.

**How to apply:** Assert that a successful save triggers the real cache refresh, then click another row without reloading. Include delayed refreshes, immediate reopening, and a failed save that preserves the draft.
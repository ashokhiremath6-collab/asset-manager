---
name: Browser tests on Replit Nix
description: Environment constraints for reliable Playwright browser and keyboard-interaction tests.
---

Use the Nix-packaged Chromium executable explicitly for Playwright. In keyboard tests, anchor focus on a known fixture element before pressing Tab instead of assuming the first page-wide tab stop.

**Why:** Playwright's downloaded Chromium can fail to launch because its expected Linux shared libraries are absent in Replit's Nix environment. Replit development overlays can also add focusable controls to the global tab order.

**How to apply:** Keep Chromium in the project's Nix dependencies, resolve that executable in the browser-test configuration, and test keyboard transitions relative to fixture-owned controls.
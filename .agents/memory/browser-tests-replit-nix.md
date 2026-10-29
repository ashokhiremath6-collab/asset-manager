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

Keep browser fixtures aligned with the real read contracts, including scoped query parameters and object-versus-array response shapes. Do not loosen production financial safeguards to satisfy outdated fixture expectations.

**Why:** Broad catch-all mocks returned arrays for newly added history-report objects and missed position-scoped requests, causing misleading page crashes or empty histories. Old return assertions also expected averages or native returns where the app now requires complete cash-flow evidence.

**How to apply:** Add explicit mocks for the reads a scenario uses, and retain meaningful assertions for unavailable evidence, ownership, currency, and atomic saves when updating UI selectors.

When mounting an actual app component in an isolated browser preview, use the same Vite-transformed dependency module URLs and query-client instance that the component uses.

**Why:** Importing an unversioned prebundle of React Query alongside a versioned app component creates distinct provider contexts; the preview then throws "No QueryClient set" despite appearing wrapped.

**How to apply:** Prefer mounting under the app's normal provider. For a one-off isolated render, resolve versioned dependency URLs from the transformed source and reuse the app query client; verify the browser has no uncaught errors before capturing a screenshot.

Cold full-app Vite compilation can exceed a short browser-test navigation budget, especially with concurrent workers. Distinguish a navigation timeout from a failed interaction assertion.

**Why:** Two initial full-app pages timed out during cold compilation; a serial run reached the UI and exposed a separate incorrect test selector.

**How to apply:** Run heavy full-app fixtures serially with enough cold-start time when diagnosing. Inspect the rendered accessibility tree before changing selectors or weakening product assertions.
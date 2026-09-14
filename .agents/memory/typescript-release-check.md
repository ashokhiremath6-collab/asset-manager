---
name: TypeScript release checks
description: Use fresh diagnostics for release checks and preserve strictness when repairing typing
---

Run the release type check without the incremental diagnostic cache, especially after changing compiler options.

**Why:** A cached check continued reporting the old ES5 iteration errors after the configured target changed. A fresh check recognized the new target and exposed the actual remaining errors.

**How to apply:** Use the project's check command for release verification. Do not disable strict checking or exclude application files to obtain a pass. Keep JSON insert validators aligned with their declared database shapes while retaining additional audit provenance.
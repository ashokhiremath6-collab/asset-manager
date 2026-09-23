---
name: PMS parser deadline
description: Prevent PMS statement uploads from remaining indefinitely in the reading state.
---

All text, vision, and history-extraction AI calls for one PMS statement must share one bounded deadline, and SDK retries must stay disabled.

**Why:** A stalled model call previously left the browser on “Reading…” indefinitely. Multiple hidden retries also repeat expensive extraction without improving a stuck request.

**How to apply:** Propagate one abort signal through every extraction pass, return an explicit timeout without saving, bound the browser request slightly beyond the server deadline, and allow the same file to be selected again.
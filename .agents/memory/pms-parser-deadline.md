---
name: PMS parser deadline
description: Prevent PMS statement uploads from remaining indefinitely in the reading state.
---

All text, vision, and history-extraction AI calls for one PMS statement must share one bounded deadline, and SDK retries must stay disabled.

**Why:** A stalled model call previously left the browser on “Reading…” indefinitely. Multiple hidden retries also repeat expensive extraction without improving a stuck request.

**How to apply:** Propagate one abort signal through every extraction pass, return an explicit timeout without saving, bound the browser request slightly beyond the server deadline, and allow the same file to be selected again.

The response deadline must bound the entire reader independently of SDK cancellation. Keep the browser timer active until the response body is read. Recognised summary-only layouts should not repeatedly seek nonexistent XIRR or dated flow tables through AI.

**Why:** A Mastertrust snapshot contains selectable summary amounts and TWRR, but a blank strategy-XIRR table. Multiple extraction passes add latency without establishing investor cash-flow evidence; SDK abort signals alone do not guarantee every awaited operation finishes.

**How to apply:** Use a bounded whole-request race plus cancellation, validate complete known layouts deterministically, preserve reported TWRR as TWRR, and keep summary capital totals separate from dated transactions. Unsupported layouts must fail explicitly rather than accept partial evidence.
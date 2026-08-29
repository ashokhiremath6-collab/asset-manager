---
name: Prospective bridge cutover
description: Fixed opening date and evidence rules for the incremental bridge-setup workflow.
---

The prospective household bridge starts on 1 September 2026, so its opening boundary evidence must be dated 31 August 2026. Setup is completed section by section rather than through one large backfill.

**Why:** The user chose a clean prospective start to avoid reconstructing unreliable history. Monthly PMS evidence must be a genuinely uploaded statement, not a manual corpus/top-up snapshot that happens to share the date.

**How to apply:** Treat bank accounts as ready only with a 31 August dated balance. Treat a PMS mandate as ready only when an attached PMS statement is dated 31 August; newer statements must not hide an already-present boundary statement.
---
name: Prospective bridge cutover
description: Fixed opening date and evidence rules for the incremental bridge-setup workflow.
---

The prospective household bridge starts on 1 September 2026, so bank opening evidence must be dated 31 August 2026. Monthly PMS statements arrive with a lag: on 1 September the latest available statements are dated 31 July 2026, so those are the setup evidence for PMS mandates. Setup is completed section by section rather than through one large backfill.

**Why:** The user chose a clean prospective start to avoid reconstructing unreliable history and confirmed that July month-end PMS statements are what will be available at the September start. Monthly PMS evidence must be a genuinely uploaded statement, not a manual corpus/top-up snapshot that happens to share the date.

**How to apply:** Treat bank accounts as ready only with a 31 August dated balance. Treat a PMS mandate as ready for initial setup when an attached PMS statement is dated 31 July; do not request an unavailable August statement.
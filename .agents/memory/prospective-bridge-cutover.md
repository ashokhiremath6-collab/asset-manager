---
name: Prospective bridge cutover
description: Fixed opening date and evidence rules for the incremental bridge-setup workflow.
---

The prospective household bridge starts on 1 September 2026. Bank opening evidence is dated 31 August 2026, while delayed PMS reporting uses the 31 July 2026 month-end statement under a 60-day tolerance. Setup is completed section by section rather than through one large backfill.

**Why:** The user chose a clean prospective start to avoid reconstructing unreliable history. Monthly PMS evidence must be a genuinely uploaded statement, not a manual corpus/top-up snapshot that happens to share the date.

**How to apply:** Treat bank accounts as ready only with a 31 August dated balance. Treat a PMS mandate as ready when an attached statement is dated 31 July; newer statements must not hide an already-present eligible July statement. Earlier PMS evidence is only needed when July is unavailable, ledger flows are incomplete, or pre-cutover performance is requested.
---
name: PMS inception-date durability
description: How PMS statement imports preserve Date of Inception across replacement snapshots.
---

**Rule:** Treat the PMS portfolio's inception date as canonical. If it is absent, recover the date from the newest prior statement snapshot whose corrected summary holding has one, then promote it to the portfolio and carry it onto the new holding.

**Why:** Statement uploads replace the visible summary holding. Saving a null date on that replacement made Date of Inception disappear, while correction overlays could leave the only valid date on an older holding.

**How to apply:** Any PMS statement-save path must update the recovered portfolio date and create the new snapshot/holding in the same tenant transaction. Read paths may fall back to the latest corrected holding for legacy rows.
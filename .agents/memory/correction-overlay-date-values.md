---
name: Correction overlay Date values
description: Type boundary between database source rows and JSON-backed effective holding overlays.
---

Use the persisted source row's timestamp for optimistic review versions, not a date field on the effective holding overlay. Treat dates coming from correction JSON as untrusted strings until validated.

**Why:** Saved corrections may replay a serialized timestamp over a database Date. A review that assumes the effective value is still a Date can crash before the user can inspect a legitimate transaction.

**How to apply:** When review or confirmation needs a stable version, read the original source timestamp and the correction version separately. Test with a correction containing an ISO date string before treating the flow as verified.
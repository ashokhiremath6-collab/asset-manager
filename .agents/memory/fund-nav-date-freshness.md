---
name: Fund NAV date freshness
description: How date-only international fund NAV observations should be aged across weekends.
---

**Rule:** Treat a provider’s date-only fund NAV as valid through the end of that stated market day before applying the freshness window.

**Why:** Aging `YYYY-MM-DD` from midnight falsely added nearly a full day. A valid Thursday Amova NAV was rejected on Monday afternoon despite a fresh SGD/INR rate, causing an incorrect statement-price fallback.

**How to apply:** Preserve the conservative freshness window and future-date checks, but compare date-only NAVs from end-of-day. Test weekend boundaries whenever changing fund-price freshness.
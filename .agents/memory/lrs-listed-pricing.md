---
name: Listed LRS pricing
description: Safety rules for confirmed foreign stock and ETF mappings, FX evidence, and durable quote-cache updates.
---

**Rule:** Listed LRS securities use a user-confirmed Yahoo symbol on NASDAQ, NYSE, or SGX only. A fresh native close and every required fresh INR FX leg must be present before enabling the mapping.
**Why:** A correct company name can still resolve to the wrong exchange or instrument, and applying a native USD/SGD price directly to an INR statement row materially misstates wealth.
**How to apply:** Keep this flow separate from international funds. ISIN is the only rename-stable instrument identity; otherwise use account+confirmed alias or a uniquely resolvable alias and fail closed after ambiguity or renaming.

**Rule:** Interactive quote confirmations must merge only their explicitly fetched security/FX evidence into the durable close-price cache under the same global lock as the scheduled refresh, retaining the newest market date per symbol.
**Why:** Rewriting the cache from process-local memory can erase unrelated or newer prices written by another app instance.
**How to apply:** Re-read durable state while locked, merge narrowly by symbol/date, preserve scheduler attempt/completion markers, and retain statement values whenever durable evidence is unavailable.
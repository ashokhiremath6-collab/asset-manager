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

**Rule:** Automatic LRS mappings are allowed only for classifier-eligible rows with an exact curated public identity and explicit provenance. Enrichment writes require analyst access and share one transaction lock with manual confirmations.
**Why:** A familiar issuer name can appear inside a structured note, and a background match must never overwrite a concurrent user-confirmed identity or let a viewer mutate tenant data.
**How to apply:** Enforce classification inside every resolver used by LRS, Dashboard, and Family Summary; accept automatic records only when exact-public metadata matches the expected instrument kind.

**Rule:** In this portfolio, the statement alias “Invesco NASDAQ 100 ETF” is user-confirmed as Invesco QQQ Trust Series 1 (QQQ), not QQQM.
**Why:** The statement alias alone was initially ambiguous; the user supplied matching DBS QQQ evidence and explicitly confirmed the identity.
**How to apply:** Keep this alias in the curated exact QQQ identity and do not return it to manual review unless contradictory statement evidence appears.

**Rule:** The supported listed channel includes the exact LSE USD accumulating Vanguard FTSE All-World class VWRA (ISIN IE00BK5BQT80); do not generalize it to VWRL or VWCE.
**Why:** DBS evidence and Yahoo agreed on VWRA.L at USD 195.52, while similar Vanguard listings use different currencies and distribution policies.
**How to apply:** Admit LSE symbols only with exact identity and native-currency evidence; preserve the existing fresh close and dated FX requirements.
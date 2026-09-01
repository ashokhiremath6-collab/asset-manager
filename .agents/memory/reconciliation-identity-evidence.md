---
name: Reconciliation identity evidence
description: Durable rules for instrument identity reuse and historical market-price evidence.
---

Exact instrument aliases are stored per tenant, asset class, source account, normalized alias, and currency. A confirmed ISIN may also be reused across accounts inside the same tenant only when the normalized alias, asset class, and currency match exactly and every confirmed source agrees on that ISIN. Automatic evidence may confirm an alias only when exact identifiers agree. Existing exact evidence must participate in later conflict checks; a new conflicting identifier makes the alias ambiguous rather than silently replacing the old identity. User-confirmed mappings take precedence.

**Why:** Imported names are not globally unique, but account-only reuse leaves the same exact security unnecessarily unidentified in another account. Tenant-wide reuse is safe only for one agreed ISIN; treating each request as the whole evidence set can otherwise silently remap an older holding or race concurrent discovery.

**How to apply:** Prefer the source-account mapping. Fall back across accounts only for one agreed ISIN with an exact alias, asset-class, and currency match. Serialize automatic discovery per tenant, retain conflicts, never fuzzy-match names, and never rewrite imported rows. Public references must retain their source URL.

K US Equities Fund-II and Silverdale Fund VCC are user-confirmed private investments. Do not search for or infer public identifiers for them.

**Why:** Public-name matching would misclassify private fund interests and could attach an unrelated listed share class.

**How to apply:** Keep both instruments outside automatic public-reference lookup; use only explicit manager or statement evidence if identity is needed later.

Kotak Pre IPO Class A2 Direct is also user-confirmed private. UTI MEPUS is the Regular Growth legacy scheme: AMFI scheme code 101834, with no ISIN published in the current AMFI master.

**Why:** Private funds must not be forced onto public schemes, and a missing official ISIN must remain missing rather than being borrowed from UTI MEPUS IDCW.

**How to apply:** Exclude Kotak Pre IPO from public lookup. Identify UTI MEPUS by AMFI scheme code 101834 for NAV lookup and leave its ISIN empty unless authoritative new evidence supplies one.

Accepted provider prices are durable observations keyed by provider instrument, actual provider market date, and native currency. Mixed-case minor units such as GBp must not be normalized into major currencies.

**Why:** Historical reports must remain reproducible after restart or provider outage, and unit/currency normalization can create 100x valuation errors.

**How to apply:** Read stored observations before live providers; persist every accepted historical or scheduled observation; reject incomplete, stale, wrong-currency, or minor-unit evidence.

Indian public identity discovery uses a persisted last-known-good master built from AMFI plan records and the NSE equity security list. Static verified aliases remain foundational overrides for broker abbreviations and legacy names.

**Why:** New listed instruments should resolve from authoritative public data without reconciliation making live network calls, while issuer outages or malformed feeds must not erase previously usable identities.

**How to apply:** Refresh public masters only in the scheduled market-data job; validate feed size and identifiers before replacing the cache. Resolve explicit source IDs first, then authoritative foundational aliases, then exact master aliases. Add narrowly scoped legal-name abbreviation aliases for well-known listed securities instead of surfacing routine manual review. Preserve ambiguity rather than fuzzy-matching, and never override conflicting explicit identifiers.
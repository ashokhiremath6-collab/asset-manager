---
name: Security-master trust boundary
description: Durable rules for global stock identity mappings and tenant-imported holding data.
---

Global security identities and aliases may be created only from curated or system-admin-approved sources. Tenant-imported holding names, ISINs, and tickers may link to an approved identity, but must never create or mutate global reference data.

**Why:** A global alias or ticker inferred from one tenant's import can silently affect pricing for every other tenant. Persistence would make that corruption durable across deployments and code rollbacks.

**How to apply:** Resolve holdings by persisted security ID, then approved ISIN, exact unique provider ticker, or approved alias. Leave unknown or ambiguous rows unlinked and statement-priced. Keep backfills idempotent, advisory-locked, and off request paths.

An ISIN's validity does not prove it was attached to the correct imported trade. If an imported security name conflicts with its ISIN, inspect the retained per-fill source before naming the position or asking for its balance.

**Why:** An imported ETF purchase carried another listed company's valid ISIN. Looking up that ISIN alone incorrectly identified the transaction; a zero balance for the company could not establish an ETF exit.

**How to apply:** Flag the identity conflict, preserve raw evidence, and obtain the correct security-specific balance and reviewed identity link. Never transfer a user's balance confirmation between conflicting securities.

Official exchange/index constituent files are approved curated sources. On an exact ISIN match, their exchange-qualified ticker may correct an older lower-authority bare ticker.

**Why:** ISIN is the durable security identity, while old seed maps may omit exchange suffixes or retain obsolete provider forms.

**How to apply:** Validate row count and uniqueness before bootstrap, preserve the official source snapshot date, and require a second bootstrap run to make zero changes.

New source-controlled verified references must be usable by quote collection even before the explicit canonical bootstrap has persisted them. The pre-bootstrap fallback may use only exact approved ISINs, tickers, or unique normalized aliases; never fuzzy or tenant-imported names.

**Why:** autoscale startup must not mutate canonical data, but waiting for a manual bootstrap can otherwise leave newly approved holdings permanently absent from the persisted closing-price snapshot.

**How to apply:** keep the persisted database identity first and authoritative, especially for private/unlisted status. Use the verified-reference fallback only when no database identity resolves, and bump the quote-resolver cache version when the approved symbol set changes.

An exact verified provider-symbol repair may normalize an obsolete ticker after the approved identity and listed-status checks, without changing the persisted security identity.

**Why:** Updating only a source-controlled reference leaves an older database mapping authoritative in production. Current holdings and reconstructed transaction records can also expose different identifiers even through the same resolver.

**How to apply:** Keep repairs exact, shared by current and historical pricing, and read-only; preserve private-status blocking. Test both the older persisted mapping and the identifier-poor ledger representation against the corrected provider symbol.

Unidentified Indian listed holdings should be resolved automatically before the closing-price refresh by conservative agreement between independent public market sources. Fuzzy matching validates names; it must not invent tickers.

**Why:** requiring source-code mappings for every newly listed or newly imported stock does not scale, while trusting one tenant-provided name as a global alias creates cross-tenant poisoning risk.

**How to apply:** require high name agreement, exchange agreement, exact NSE base-symbol agreement (or validated BSE result), and runner-up separation. Promote only the corroborated ticker under the global identity lock; create no tenant-derived global alias, and link only unchanged triggering holding rows.

For already approved NSE listings with a verified ISIN, use the official exchange equity directory as a dated, read-time symbol overlay; do not let a normal refresh rewrite the canonical security master.

An unlinked Indian holding may also resolve its exact ISIN through that validated official directory, without a per-stock source-code alias. This does not authorize linking or creating a global security.

**Why:** Requiring a bespoke mapping for each new imported stock does not scale. A verified exchange directory is independent evidence; a tenant's company name or ticker is not.

**How to apply:** Use this only when no canonical security is linked. Preserve private/non-listed exclusions and reject conflicting linked ISINs; keep explicitly reviewed corporate-action exceptions. If directory coverage is unavailable, disclose the unresolved identity rather than substituting another issuer's name match.

**Why:** An exchange rename can freeze the old provider quote while the holding's ISIN is unchanged. A tenant-provided ISIN alone is insufficient authority to redirect a different canonical security, and autoscale startup must remain read-only for global identities.

**How to apply:** Validate the downloaded exchange directory's shape, row count, and ISIN uniqueness; persist the dated directory as market-data cache. Match an approved listing's ISIN (or a curated exact reference), reject conflicting identities, and retain the old mapping on fetch failure or ambiguous evidence. Corporate actions that change the ISIN still need separate review.

## Partial directory coverage in dated holdings

An approved listed security can have a valid provider ticker but no directory ISIN. A saved statement ISIN remains usable in that case; absence in the directory is not contrary evidence.

**Why:** Production directory records for several listed stocks were incomplete, and treating the blank as a disagreement hid both their dated shares and market values.

**How to apply:** Preserve the statement identifier and the approved ticker without updating the global directory from tenant data. Still block genuinely different known identifiers, competing exact directory matches, rejected links and conflicting position lineage.
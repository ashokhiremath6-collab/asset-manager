---
name: Mutual fund dated valuation policy
description: Why MF historical NAV coverage stays stricter than stock carry-forward estimates.
---

AMFI can publish advance-dated NAVs, including Liquid BeES over a weekend. They are not completed valuations and must not displace the latest genuinely dated observation.

**Why:** An advance-dated publication replaced a valid NAV in the shared snapshot; the reader rejected the future date and fell back to an undated statement value, blocking the entire Dashboard.

**How to apply:** Recover completed observations in the scheduled feed refresh using the exact scheme code and compatible ISIN from AMFI's dated report. That report has a different column order from NAVAll and can repeat schemes across dates; select the latest eligible date, not the last row. Retain real prior dates on provider failures; never redate future NAVs or add external provider requests to Dashboard reads.

Do not automatically extend the stock report's unlimited nearest-earlier price policy to historical mutual-fund NAVs. Keep the seven-day historical NAV limit unless the user explicitly approves a disclosed estimate policy for funds.

For a fully exited fund, the zero terminal valuation must follow its complete reconciled exit history, not an older imported statement date or a newer live NAV date. This does not relax historical NAV coverage for open positions.

**Why:** A reviewed redemption can correctly reduce a current holding to zero while its snapshot still retains a pre-sale statement date. Using that statement date as the XIRR cutoff excludes the already-saved sale and falsely reports unreconciled remaining units.

**How to apply:** Require an exact owner/position link, valid dated monetary flows, and a complete ledger reconciling to the explicit zero balance. Keep the source statement date unchanged; align the effective zero valuation and XIRR cutoff with the reconciled terminal cash-flow date across holding and portfolio consumers. Incomplete or contradictory histories must remain unavailable.

**Why:** The user previously approved extended stale closes specifically for stocks. Treating an old NAV from a discontinued or changed scheme as a current historical boundary would silently broaden that approval.

**How to apply:** Past fund boundaries need an exact scheme identity and an eligible dated NAV. Today's reconciliation may use the current register's dated NAV or statement mark, with its actual observation date visible.

The legacy name “Nippon India ETF Liquid BeES” refers to the ETF now labelled “Nippon India ETF Nifty 1D Rate Liquid BeES - Direct Plan”; this is not approval to convert other funds from Regular to Direct.

**Why:** Public scheme metadata checked on 2026-10-25 identifies this ETF as ISIN INF732E01037, scheme 140086. Its changed label can defeat ordinary plan-sensitive name matching. The historical provider actually reports ₹1,000 NAVs at the reviewed boundaries; that must remain fetched evidence, never a constant-price assumption.

**How to apply:** Use only the verified exact ETF identity/legacy aliases. Keep other fund-plan safeguards and seven-day dated NAV limits. Do not require a current daily NAV cache to identify this verified historical scheme.

For the current Short Term Funds page only, treat displayed values as current as of today's IST date, even when their saved statement dates are older or missing.

**Why:** On 2026-10-11 the user explicitly instructed: "Presume that values displayed are current values."

**How to apply:** Use today's date for the current STF XIRR ending value and disclose the approved assumption. Preserve original marks and transaction dates. Keep ownership, currency and unit-reconciliation safeguards; do not extend this assumption to historical reports or other fund registers.

On 2026-09-21 the user approved reconciling fund history from current saved entries temporarily, rather than requiring re-entry through another workflow.

**Why:** The existing holding/XIRR screen accepts saved purchase date and cost, while the new dated report initially rejected those same positions for lacking separate unit-ledger rows. The user wants one consistent data-entry workflow.

**How to apply:** Where there is no related ledger evidence, permit a disclosed read-only assumption that current units were acquired on the saved purchase date for the saved purchase value. Label the basis in rows and totals; do not claim independent historical verification or persist synthetic trades. Recorded, partial, reversed or rejected history remains authoritative and must not be bypassed by this convention. This approval does not relax historical NAV requirements.

Provider failures and report-budget exhaustion are retryable coverage failures, not evidence that a historical NAV does not exist. Keep partial totals visibly incomplete while allowing a read-only retry.

**Why:** A bounded report can finish before an upstream retry succeeds; treating the timeout as a permanent missing price made normal funds appear to have historical gaps.

**How to apply:** Preserve the distinction through caching and the user-facing result. Never relax the exact-scheme/seven-day rule to make a retry succeed, and never cache a failed lookup as a permanent missing valuation.

Debt cash-flow-only history must not be treated as a verified unit ledger. Name-only redemption records may identify a potential conflict, but cannot authorize linking or reconstruct an opening purchase.

**Why:** Debt register exits can retain a redemption without enough opening-position evidence; manual cash-flow entries also do not establish unit movements. Applying the saved-current-unit assumption over either would fabricate history.

**How to apply:** Keep these positions visible as unresolved, including orphaned exit history. Use corrected saved purchase entries only in the absence of related history, or require reconciled, explicitly linked unit transactions. Historical debt prices follow the same exact-scheme and seven-day rules as other funds.

For Short-Term Funds, distinguish a complete linked exit from a record-only removal. A complete purchase/redemption unit ledger can establish zero terminal units; a removed entry's retained snapshot cannot establish an exit.

**Why:** This register has both transaction-driven exits and fresh-entry removals. Treating their shared absence from current holdings as the same event would manufacture proceeds or erase unresolved history. Older owner-name-only transactions must also block saved-entry assumptions when they could belong to the position.

**How to apply:** Resolve owner names only when uniquely matched, never use names to establish position or pricing identity, and retain unresolved removal evidence. Use explicit statement/mark dates for current comparison; the register's edit timestamp is not a valuation date.

Use the provider's bounded startDate/endDate query for single-date valuations, not full fund history or a current-NAV overlay.

**Why:** Repeated production Canara full-history timeouts persisted after adding retries. The same exact scheme's seven-day range returned the requested historical NAV in under a second in the application check. Retrying oversized requests alone did not solve the underlying cost.

**How to apply:** Keep range responses separate from full-history performance caches; validate returned scheme identity and still enforce date eligibility locally even if the provider ignores range parameters.

The total wealth bridge must consume the same effective fund source projection and dated calculator as the Equity Mutual Fund section, replacing its legacy fund contribution rather than adding a second one.

**Why:** The user validated the fund-section results and explicitly asked for those results to form the fund contribution to the total date-to-date bridge. A separately reconstructed snapshot calculation would reintroduce different values and assumptions.

**How to apply:** Filter owners before aggregation, use the selected closing dates without an extra opening-day shift, preserve native currencies and visible saved-entry assumptions, and carry unresolved positions into the total's incomplete coverage. Equity ETFs have their own disjoint contribution using the same fund source records; never include them in both classes.

An exact AMFI scheme identity established by the strict current-NAV matcher must be carried into bounded historical NAV lookup, including when the imported row lacks a stored scheme code or ISIN.

**Why:** Name-resolved ETF rows could display a verified current NAV but fail every earlier-date request because historical lookup discarded that verified scheme code and attempted identity again from missing raw identifiers.

**How to apply:** Preserve the matched AMFI scheme code on the effective holding used by both the section and dashboard bridge. Do not replace strict plan, payout, alias, and ambiguity checks with fuzzy historical matching.

For read-only return audits, an unavailable current AMFI feed is not proof that a holding lacks a scheme identity. Reuse an exact ISIN-to-scheme mapping from the trusted persisted AMFI snapshot, then independently fetch the dated NAVs.

**Why:** A current-feed lookup returned no mappings for every fund in an audit, although the production snapshot retained all exact identities and the historical NAV service successfully supplied the required dates.

**How to apply:** Keep identity evidence separate from current-feed availability. Do not use fuzzy names, assume zero values, or run a cache-refresh writer merely to perform a read-only audit.

Historical holding tables must retain supported purchase dates and dated remaining cost separately from period gain and XIRR. A missing NAV does not erase valid purchase evidence.

Unmatched counter-fund switch links must not erase independently reconciled destination units or verified dated NAV values. Keep the switch warning and performance unavailable.

**Why:** A saved full-history repair left the date-filtered fund row entirely blank because a performance linkage warning also suppressed its supported position evidence.

**How to apply:** Separate unit-history blockers from counter-fund performance blockers. Retained original cost can support an unchanged, explicitly reviewed final position after all recorded movements; do not generalize this into guessed historical lot costs.

**Why:** The date-filter projection omitted purchase metadata entirely, leaving cost and gain columns blank even for supported saved-entry positions. Period investment totals are not remaining purchase cost.

**How to apply:** Saved-entry assumptions or complete dated acquisitions can establish cost. After redemptions, a single acquisition or equal unit costs establish remaining cost without a new lot-allocation policy; mixed-cost lots require reviewed allocation evidence. Preserve an explicit unavailable reason instead of substituting today's cost or selecting an unapproved FIFO/average-cost method.

Individually reviewed Overnight-to-Balanced-Advantage switch links may retain different posting dates and minor gross-versus-net allocation differences.

**Why:** The user explicitly approved linking the reviewed instalments without rewriting their dates, units, NAVs or cash amounts. Equal-date/equal-amount requirements would prevent these real statement pairs from being linked.

**How to apply:** Limit the exception to the exact reviewed instalments and scoped owner identities, with durable audited links and an all-or-nothing save. Each fund's XIRR uses its own recorded cash amount and date. Preserve the difference as evidence; do not invent a fee, bank movement or broadly relaxed matching rule.
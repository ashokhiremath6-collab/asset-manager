---
name: Contract note import
description: Durable integrity rules for universal contract-note imports and reversals
---

Automatic reader failure must have a self-service recovery path; third-party users cannot be expected to repair the backend.

**Why:** The user explicitly required ordinary document problems to be resolvable within the product, not through repeated developer intervention.

**How to apply:** Allow explicit user transcription/correction against retained source evidence, label it user-entered rather than automatically verified, and keep the normal owner, duplicate, history and separate holding-application checks. Manual acceptance must never turn failed automatic extraction into a claim of verified completeness.

Additional stock purchases must not be blocked solely because multiple existing entries share the reviewed owner and exact security identity. Show an alert and allow confirmation, with the destination and before/after balances visible.

**Why:** The user explicitly identified the Triveni transaction as an additional purchase and required an alert plus confirm-and-save rather than a disabled action.

**How to apply:** Apply the new shares and actual purchase cost once to one disclosed matching entry; preserve other lots. Allow a reviewed destination change without requiring it for the default. Keep owner, currency, identifier, stale-review and duplicate-application protections; this approval does not authorise merging existing records or overriding ambiguous sales.

The user's target for the stock reconciliation exercise is a verified ISIN link for every stock ever owned, including exited positions. The user expects all future stock purchases to have ISIN evidence in their contract notes.

**Why:** Complete security identity coverage is intended to prevent repeated historical disconnections, not just repair currently held positions.

**How to apply:** Treat this as a completion criterion, not as already achieved. Keep owner/account and unique transaction identity separate from security identity; never assume one ISIN identifies one family member's position or permits a duplicate transaction.

Review evidence must be isolated by position, not just by contract-note ID.

**Why:** One broker note can contain sales for multiple securities. A missing or conflicting row for one security must not invalidate another security's already-approved reconciliation on that note.

**How to apply:** Include exact owner and security identity when grouping or caching reviewed evidence, and test mixed-security notes with one incomplete position.

The browser may select row IDs and confirm review, but it must never submit authoritative parsed values, identifiers, review flags, or source metadata. Keep those in a short-lived server session bound to tenant, user, and destination.

**Why:** Client-supplied parser output lets callers forge confidence/identifiers and bypass conservative matching or deduplication.

**How to apply:** Resolve selected rows and parsed header metadata from the server session at import time. Preserve one ledger row per source fill, including raw evidence and broker IDs.

A broker trade ID alone is not a proven unique fill identity in saved imports.

**Why:** Production evidence contains distinct order IDs and quantities sharing the same broker trade ID within one note. Treating file hash plus that trade ID as unique discarded genuine fills in portfolio reconciliation.

**How to apply:** Check source/order identity and preserved fill evidence before declaring rows duplicates. Never collapse distinct orders merely because their parsed broker trade ID repeats.

The import mode is server-session authority and starts as `HISTORY_ONLY`. A separate, explicitly confirmed holding review may apply actual BUY/SELL trades exactly once, including already-imported notes.

**Why:** The user explicitly approved applying completed transactions to actual holdings, superseding the absolute history-only restriction. Automatic application would still risk double counting an already-updated register.

**How to apply:** Keep initial import balance-neutral. Review exact owner/book/security quantities and costs before applying. Bind the confirmation to user, tenant, note, ledger and effective holdings versions; preserve original ledger evidence without adding duplicate cash flows. Persist application audit and prevent replay. Block reversal of an applied note unless an audited holding inverse is implemented.

Leaving the second holding-application step does not discard a confirmed note's history-only ledger rows. A backdated holding application can also appear to have no effect in the current view if a later-dated statement snapshot remains authoritative, while its ledger rows still affect returns.

**Why:** A July 2026 contract note's 3,050-unit holding application produced a historical 11,650-unit snapshot but left a later-dated 8,600-unit statement visible; another note left unapplied still contributed 2,500 units to history. The sum matched a reported XIRR quantity gap, yet ordinary undo was blocked.

**How to apply:** Audit note fills, manually recorded trades, as-of dates, source and derived snapshots together before changing anything. Never delete the backdated snapshot or directly subtract units. Require an audited compensating application inverse and confirmed economic identity before marking broker fills as evidence for manual trades; guard future applications against non-current snapshot dates.

For an unchanged balance after a successful import, distinguish recorded trades, a prepared review, and committed holding application before blaming display caching.

**Why:** A live incident had a saved sale and prepared review but no completed holding application. Reimporting or directly reducing the balance could duplicate the sale when the pending note is eventually applied. Missing completion evidence does not establish whether the user closed the review or a confirmation request failed.

**How to apply:** Resume the existing note through a fresh reviewed application. Make incomplete holding updates explicit and keep pending notes discoverable after closing. Test fractional remainders, review expiry and exactly-once recovery without rewriting original trades.

Imported fills reconcile to manual history at confirmation within the exact entity, destination book, strong security identity, action, and date. Read-time projections must honor the persisted result; same-day manual and imported rows with a null legacy status are additive, not an inferred duplicate or conflict.

**Why:** Contract notes prove source facts but must not duplicate a manually entered economic event or override a deliberate correction. Conversely, a same-day manual balance and separate imported fills can both be genuine; inferring disagreement from the date alone dropped valid ONGC shares.

**How to apply:** Persist `MATCHED_EXISTING`, `RECORDED_NEW`, `CONFLICT`, or `UNAVAILABLE` plus matched manual IDs and aggregate amounts. At read time, exclude or fail closed only from those statuses, reversals, and corrections. Use ISIN, then exact exchange+symbol+series; never names or bare tickers.

Later manual transactions can duplicate older imported fills whose original reconciliation was legitimately `RECORDED_NEW`. Explicit evidence links must preserve the original fills and bind to the manual economics, not rewrite source rows.

**Why:** A closed legacy holding without an ISIN and a broker-identified sale can appear as separate report rows. The user approved linking the same completed sale as evidence; a similar name or amount is not enough for an automatic link.

**How to apply:** Offer same-owner/book/date/side/quantity candidates with a visible bounded rounding difference, then require explicit confirmation. Keep an append-only link audit, count manual cash once, group linked evidence with the manual history even after full exit, and block subsequent holding application. Changed or reversed manual targets must fail closed.

Repeated parses with the same tenant, destination key, broker note number, and trade date are replacement versions of one document. Complete-history projections use only the newest non-reversal import version.

**Why:** Counting every parser attempt as additive created a large false Unassigned ledger even after a later version was confirmed to the correct owner.

**How to apply:** Version-select before entity scoping, snapshot quantity checks, or XIRR aggregation. Preserve unknown imports and append-only reversal rows; never deduplicate across tenants, destinations, note numbers, or trade dates.

Historical holding statements are complete quantity checkpoints, never candidates for the current snapshot. Performance must fail closed when ledger quantity cannot bridge consecutive checkpoints or the authoritative current quantity.

**Why:** A plausible XIRR or gain calculated from missing buys, oversells, unsupported splits, or a historical statement accidentally treated as current is materially misleading.

**How to apply:** Mark statement snapshots `HISTORY_ONLY`, exclude them from every current-snapshot selector, compare consecutive checkpoint quantities against unique intervening buys/sells, and return unavailable gains/XIRR instead of guessed values when coverage is incomplete.

Holding mutation may match only exact ISIN, then exact exchange + symbol + series. Names are evidence, never an automatic mutation key. Entity selection is an exact boundary; blank means unassigned only.

**Why:** Same-name securities and family members can otherwise be silently merged into the wrong position.

**How to apply:** Ambiguity must fail closed. A reviewed identifier-less BUY may create a separate holding, but must not alter an existing same-name row.

Identifier-less legacy holdings may receive a contract-note identifier only after the user explicitly selects the exact holding and the server revalidates it in the locked latest snapshot.

**Why:** Historical statement imports can preserve quantity and owner but omit every security identifier. Automatic name matching is unsafe, while rejecting every sale makes those valid positions unusable.

**How to apply:** Restrict choices to the selected portfolio/entity with positive quantity, plausible name evidence, and no identifier conflicts. Persist the exact import pre-image locator so append-only undo restores the legacy state without name matching.

Explicit review cannot override a deterministically ineligible asset class.

**Why:** Universal broker documents may mix cash equity with F&O, currency, commodity, debt, or mutual-fund rows; importing those as equity corrupts holdings.

**How to apply:** Drop known non-cash rows before creating a review session and re-check eligibility at import. Keep uncertain cash-equity data reviewable, but never make known derivatives review-overridable.

Direct Equity snapshot history is append-only. Imports create derived snapshots; reversals append inverse ledger rows plus corrective snapshots, and must never delete or rewrite historical snapshots.

**Why:** Audit evidence must survive reversals, while newer authoritative statements must not be overwritten by an old pre-image.

**How to apply:** Serialize every portfolio snapshot writer with the shared transaction lock. Persist post-import affected-state signatures and reject reversal when a later/current snapshot changed an affected security.

Inside tenant import transactions, error paths must throw with a status code rather than return an error object.

**Why:** Returning commits fingerprints and partial writes.

**How to apply:** Insert dedup records and holding/ledger changes in one tenant transaction; let thrown failures roll back all of it.

Model extraction must never treat a token-limited response as complete.

**Why:** Large contract-note chunks can produce valid-looking but incomplete trade arrays when the model reaches its output limit, silently hiding fills from review.

**How to apply:** Keep chunks bounded, inspect completion reasons, and recursively split/retry truncated or incomplete JSON. Show extracted, reviewable, and selected counts separately in the review UI.

When a broker PDF exposes deterministic physical fill rows with stable order/trade IDs, those rows outrank a shorter valid-looking model response.

**Why:** Kotak multi-page notes can contain dozens of clean detail rows while the model returns only the first few without signaling truncation.

**How to apply:** Parse and deduplicate the physical rows by broker IDs, preserve one ledger row per fill, and use printed broker summary rows (not duplicate model variants) to reconcile quantities and enrich identity. Never split or invent fills from a summary total.

Do not impose a minimum digit count on Kotak trade IDs; its text layer can join a time directly to either short or long IDs. Verified parsing must cover every physical fill and reconcile both quantities and net monetary totals before bypassing AI.

**Why:** Seven-digit IDs were silently missed by an eight-digit minimum, while a partial model extraction masked the missing rows. Legal sections also depressed document-wide model confidence despite a fully readable contract note.

**How to apply:** Separate the fixed-width time from the remaining numeric ID, test short and separated IDs, and reserve verified status for source-complete, financially reconciled extraction.

Recognized deterministic layouts must fail closed when verification fails; a larger AI row count is not evidence that it recovered the source correctly. Other layouts remain explicitly unverified.

**Why:** Falling back after a known layout fails its source checks can turn missing fills or inconsistent amounts into an apparently successful import. Format-level regression matrices are required rather than ticker-specific exceptions.

**How to apply:** Verify physical coverage, unique source identities, valid dates/times, signed cash, rates and summary quantities/amounts together. Exercise spacing, pagination, ID widths, exchanges and both sides with synthetic fixtures; never commit private notes as fixtures.

A mirrored BUY/SELL summary total may be corrected to a one-sided note only when multiple distinct verbatim rows each contain their own unique broker trade ID and explicitly prove the same side and quantity.

**Why:** Some broker summary tables repeat one total into both extracted columns, but equal BUY/SELL totals can also represent a genuine same-day round trip. Detailed source rows must independently disambiguate the two cases.

**How to apply:** Source-bind every trade ID with identifier boundaries (including validated collapsed time+ID PDF tokens), preserve original summary values and proof metadata, and reject duplicate rows or any unproven/contradictory evidence.

Parsed client names may preselect ownership only through one unique case/whitespace-normalized exact entity match.

**Why:** Broker casing should not leave a known owner blank, but fuzzy or ambiguous owner matching can mutate the wrong family member's holdings.

**How to apply:** Use the workspace entity's canonical name, revalidate it server-side, and leave unmatched or ambiguous names unassigned for explicit selection.

Large imports must batch independent database writes and bound advisory-lock waits.

**Why:** Sequential snapshot cloning and one-ledger-insert-per-fill can make large notes look stuck, while an unbounded advisory lock can leave the client waiting indefinitely.

**How to apply:** Keep holding arithmetic sequential where fills depend on prior fills, but batch snapshot clones and ledger inserts inside the same transaction. Use a transaction-local lock timeout and preserve retry-safe deduplication.

Reviewed holding application must use the current snapshot for each owner, not the last globally inserted snapshot. Cross-register source links require explicit same-owner review, and value-only alternatives require a confirmed remaining unit balance.

**Why:** A later single-owner statement can hide another owner's still-current stock entries. A broker note may also sell assets stored under Alternatives or Short Term Funds. A summary quantity of one is not a real unit balance and does not establish a full exit.

**How to apply:** Keep owner markers through source selection, overlay identity corrections, and bind source choices and declared remaining units to the one-time review. Update all affected registers atomically, preserve the original fills, and prorate existing value/cost without presenting that as a fresh market valuation.

Parsing, reconciliation and confirmation must share the same bounded fill capacity, including review acknowledgements and optional holding links.

**Why:** A large note could be fully parsed and displayed but rejected at approval by a smaller request-array limit. Splitting a source note into partial confirmations is not a safe workaround for document-level deduplication.

**How to apply:** Reject unsupported sizes before offering approval, keep all request-array bounds aligned, and test confirmation with more than a thousand distinct source fills. Never truncate or aggregate the source fills to fit a request limit.

Once a user corrects a parsed DBS ledger row, the corrected row's date and economics are authoritative. Do not automatically reuse the old linked cash leg unless the active row is still explicitly parser-marked as a DBS security leg.

**Why:** Correction lineage can intentionally replace a recent DBS transaction with older manual history while retaining source-link metadata for audit. Reusing the stale cash leg moves the corrected investment cash flow back to the original statement date and distorts XIRR. Reporting-currency defaults on manual history can also differ from the original DBS leg currency, so a currency mismatch must not preserve an otherwise superseded cash leg.

**How to apply:** Linked-event IDs alone are insufficient for cash-leg pairing after correction. Require active DBS parser provenance plus a security-leg kind before substituting cash-leg amount/value date; otherwise use the corrected row's own amount and trade date. When suppressing stale linked cash rows, an active manually corrected security leg wins even if its currency label differs; retain currency separation only between genuine DBS-parsed legs.

When someone needs to correct a disputed stock holding and its history, prefer a narrow window for an authorized analyst to edit the actual statement holding and manual entries through audited corrections, rather than building automatic reconciliation first.

**Why:** The user explicitly rejected a complex automatic fix and asked for a practical editing window for a trusted analyst. Simplicity does not imply that changing a current holding will resolve duplicated broker-note flows.

**How to apply:** Show owner, dates, source statement, manual candidates, and before/after values clearly; leave imported broker evidence intact and state plainly when a duplicate history gap remains outside what those edits can repair.

Deterministic broker parsers may claim complete extraction only after inventorying all trade-bearing sections in the document, not merely reconciling the first recognized section.

**Why:** Legacy Kotak HTML can reconcile its first summary and annex perfectly while additional sections or headerless physical fills remain unread. These fills can lack a side column because their side comes from a separate total; requiring a side column to detect them silently loses evidence.

**How to apply:** Reject unsupported extra sections and physical-fill signatures outside the verified annex. Reconcile every supported fill, retain exact printed identifier conflicts as blockers, and never extend HTML layout support through an unverified fallback.

An extraction error saying that a contract-note section is missing does not establish that the uploaded document is incomplete.

**Why:** A complete legacy broker HTML note had both its summary and physical annex, but malformed presentational markup caused the reader to skip the summary and report it as missing.

**How to apply:** Inspect the actual uploaded source before asking the user to regenerate the document. Distinguish unsupported extraction from absent source evidence; keep monetary reconciliation strict when extending layout support.

Successful parsing in the workspace, even with production compilation settings, is not verification of the published upload path.

**Why:** The provided HTML copies parsed correctly locally while the user confirmed continued failures after publishing.

**How to apply:** State exactly what was verified. Correlate live failures with a reader version, source fingerprint and section-coverage flags, without logging document contents. Compare the failing source fingerprint and exchange with available fixtures: passing a BSE sample does not establish support for a different NSE note. Obtain the actual failing HTML instead of repeating checks against a different source. Do not claim the live import is fixed from local parser tests alone.

Exchange-traded liquid-fund contract notes belong to Short Term Funds, not automatically to Direct Stocks just because the broker calls the section “Equity”. Retain zero-unit STF positions as historical evidence after reviewed exits.

**Why:** Broker cash-market terminology includes fund units. Routing these notes to stocks would put their flows in the wrong return calculation; deleting exited fund rows would lose the dated position baseline.

**How to apply:** Require verified fund identity and an exact owner, use the final bill rather than pre-levy fill proceeds, and disclose any proportional allocation of remaining bill charges. Save history before separate current-holding approval; block unsupported layouts and backdated reapplication instead of guessing.
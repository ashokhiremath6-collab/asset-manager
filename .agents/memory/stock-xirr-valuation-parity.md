---
name: Stock XIRR valuation parity
description: Direct-stock values and returns must share the same dated valuation
---
History replacement's derived closing value must not be treated as an explicit manual market-valuation override.

**Why:** Rescaling an old source price to corrected shares accidentally froze pricing, despite a valid newer close already being cached.

**How to apply:** Separate derived quantity/cost adjustments from explicit valuation approvals, including existing correction receipts. Preserve genuine manual price/value protections before and after the history replacement.

Bundle stock XIRR with its displayed valuation; never let a separately fetched snapshot-based return override a repriced holding.

**Why:** A stock bought at its old snapshot value displayed a current market gain but approximately zero XIRR because the performance endpoint still ended its cash flows at the old cost-valued snapshot.

**How to apply:** Use one calculation policy for Direct Stocks list and detail responses, carrying the quote observation date and current value together. No dated quote means no live-price XIRR; do not substitute today's date. Preserve explicit unavailable results rather than falling back to imported percentages. Re-read effective transactions on saved changes, and leave dedicated foreign/LRS accounting paths intact.

Treat production-data replay and browser refresh as separate verification requirements.

**Why:** The affected live ledger can calculate correctly in a read-only replay while an already-open page retains an older unavailable report. Passing calculation and release tests alone does not establish that the user's displayed result has refreshed. On 2026-09-18 the user confirmed the report worked after the refresh correction; preserve browser-refresh verification rather than treating calculation-only checks as sufficient.

**How to apply:** Verify stale-to-current report replacement, including failed refresh and retry, without changing saved history. Distinguish a tested workspace fix from a verified live result, and state when publishing is still required.

The Direct Stocks portfolio report covers Direct Equity books, not the separate Promoter or IIFL registers. Import-review flags and return-calculation issues must be labelled separately.

**Why:** Including those other registers made AIFs and a bank-labelled row block the Direct Stocks XIRR; a generic “Needs Review” filter then misleadingly said there were no issues.

**How to apply:** Preserve each module's records and accounting, but use the displayed module's scope for its report. Show explicit calculation reasons rather than describing every unavailable return as missing history.

Working-history parity requires the same import-version selection, saved-purchase fallback, dated distributions and chronology checks—not only the same price. Historical checkpoint comparisons remain separate audit evidence.

**Why:** Sharing prices alone left the detail page accepting an earlier oversell that the portfolio report rejected, and saved-purchase baselines differed between consumers. A fresh read-only audit also exposed conflicting current ISINs that per-position fixtures missed.

**How to apply:** Exercise whole-current-book parity on scoped read-only extracts as well as synthetic lifecycle tests. Fail closed on conflicting security identities. Never interpret zero parity mismatches as proof that source records or snapshot-only valuations are correct, and never auto-merge legacy owners by name and quantity.

Aggregate XIRR labels must never fall back to a value-weighted average of individual annualized returns, including table group headers.

**Why:** The Direct Stocks card could correctly refuse an unreconciled portfolio return while the holdings table still displayed a plausible-looking weighted percentage. Short holding periods amplify the misleading result.

**How to apply:** Require combined dated cash flows for any portfolio or subgroup XIRR. Keep unavailable results unavailable across all summary surfaces. Verify individual returns against actual dates before interpreting a large annualized percentage as a calculation error.

Explicit ledger links must survive replacement snapshots through the effective historical holding, not by rewriting saved trades or matching company names.

**Why:** Reviewed contract-note application creates new holding IDs. An identifier-less manual purchase can remain validly linked to the previous row while identifier-bearing fills match the new row; dropping that purchase makes reconciled history appear incomplete.

**How to apply:** Resolve historical links before per-holding filtering in every return consumer. Batch tenant-scoped source lookups, apply saved source corrections, and require unique exact security identity within the same portfolio, owner and currency. Preserve ambiguity and removed-record guards. Subcategory assignments must remain independent of these projected ledger links.

Show Overall XIRR and Current Holdings XIRR separately. Overall is lifetime performance, including completed exits and re-entries. Current Holdings means the open investment cycle, not FIFO-selected unsold lots.

**Why:** The user explicitly chose to retain whole-stock lifetime performance and approved current-cycle purchases, partial sales and dividends since the last full exit as the second measure. A historical gain and a current unrealised loss can coexist legitimately.

**How to apply:** Use the same dated ending valuation for both measures. Exited positions retain overall XIRR but have no current cycle. Preserve reconciliation guards and refuse a cycle boundary when same-day execution order cannot establish whether a full exit occurred. Never average either measure to obtain a group return.

Fully exited stock history must retain the corrected historical source identity even when no current row exists, including when an entire book has exited.

**Why:** A resolver limited to live positions split identifier-less historical purchases from ISIN-bearing closing sales, producing equal positive and negative orphan balances despite saved ISIN corrections.

**How to apply:** Carry authoritative historical identity in a read-only stock projection; never fabricate a current holding. Preserve owner/book/currency, removed-record, folio and fresh-position boundaries. Only genuinely reconciled zero-unit histories qualify as completed exits.

A contract note's import destination is not necessarily the owning asset class of every fill. Applied, explicitly reviewed source selections govern the Direct Stocks report scope.

**Why:** A mixed note contained sales already reconciled to Alternatives and Short Term Funds. Counting those sales again in Direct Stocks created false missing-purchase warnings, even though the source links and remaining balances were retained correctly.

**How to apply:** Require the applied note, matching security key, selected source and tenant/owner/currency evidence before excluding a cross-class fill from Direct Stocks. Keep the original ledger and source records intact; never infer the owning class from a similar name or hide an unresolved transaction.

Historical Direct Stocks is an all-stock owner-scoped report, while the current table can show a strategy-allocated subset. Always disclose both scopes and compare full-scope quantities and dated values before interpreting a difference as wealth movement.

**Why:** A reported historical/current mismatch was partly an all-stock versus “Stocks 1 + 2 + 3” comparison. Present-day allocations do not establish the strategy ownership of past cash flows.

**How to apply:** Keep current strategy subtotals separately labelled; do not prorate historical trades using current allocations. A today-boundary comparison must reuse the current page's dated valuation marks and preserve missing history, price dates and quantity failures rather than force equality.

Approval to backtrack historical shares from today's position does not authorize synthesizing historical purchase cost or inception cash flows. Quantity/value coverage and performance coverage are distinct.

**Why:** A saved aggregate purchase cost can hide multiple acquisitions, prior exits and distributions. Valid dated shares can coexist with unavailable cost and XIRR; a plausible return would otherwise misrepresent incomplete evidence.

**How to apply:** Preserve dated shares and marks when actual inception trades are missing. Refuse unknown intraday cost/cycle ordering and unverified corporate-action continuity. Historical financial totals must not treat unavailable cost or gains as zero.

Demergers can need a fully exited predecessor's verified historical identity, not just the receiving company's current holding.

**Why:** Older identifier-less purchases, later identifier-bearing broker sales and corporate-action legs can refer to different snapshots of the same predecessor. A current-only identity lookup splits its complete history and wrongly excludes the receiver's XIRR.

**How to apply:** Preserve explicit, uniquely evidenced predecessor identity at read time. Allocation replay must include the verified historical rows and source IDs represented by the reconciled security's actual flows, including unlinked broker fills. Keep scope, conflict and numerical reconciliation checks; never manufacture an allotment purchase or rewrite approved transactions.
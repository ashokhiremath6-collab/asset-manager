---
name: Dashboard projections
description: Durable storage and valuation rules for dashboard activity feeds and net-worth bridges.
---

Dashboard activity feeds and net-worth bridges must be computed on demand from existing audit ledgers, snapshots, valuations, and cash-flow evidence. Do not add derived feed-history tables, bridge-history tables, or duplicate daily rollups merely to render these views.

Monthly entity activity is an entry-verification view, not a new reconciliation process or a measure of external portfolio contributions. Include recorded investments and capital withdrawals across native ledgers; keep income and ordinary bank spending separate.

**Why:** The user requested one dashboard view to verify monthly entries without revisiting every asset class. Internal switches and redemptions must not become external additions or expense withdrawals in portfolio XIRR.

**How to apply:** Resolve corrections before month selection, preserve reviewed ledgers, and consolidate monthly lines for the same day, owner, book/account, security, currency and action—even across contract notes and effective corrections. Keep original lines collapsed underneath and show the consolidated activity count, not the fill count. The user reiterated that raw repeated line items are not an acceptable dashboard summary. Total only the displayed scoped records in separate native currencies. Do not synthesize transactions from imported position values or infer a full exit from cash alone.

The Dashboard Bridge dialog is an asset-class summary: opening value, closing value, change and totals. Do not place holding-level details or the recorded-activity feed in this dialog.

Bridge calculations require an explicit “Show bridge” click after both dates are valid. Opening the dialog, editing dates or choosing “Latest dashboard” only prepares the date selection.

**Why:** The user explicitly requested that calculations wait for date confirmation instead of starting as soon as the dialog opens.

**How to apply:** Keep draft dates separate from the submitted request and require submission for a new entity scope. Preserve successful results without automatically recalculating them.

When Alternatives category rows exist, omit the empty generic Alternatives placeholder. Preserve actual uncategorized holdings and category values.

Every displayed bridge difference, including each asset-class row, headline and footer, must equal its displayed closing value minus its displayed opening value whenever both are available. Never source displayed differences from another subtotal.

**Why:** The user repeated that both the headline and asset-class differences must be simple subtraction of the adjacent values. A matched-position subtotal can use different coverage and must not be presented as their arithmetic difference.

**How to apply:** Subtract the same displayed boundary values in every row, retaining a dash only when either value is missing. Zero is a value. Preserve completeness flags, matched-value evidence and reconciled records. This arithmetic is movement in available valuations, not independently verified performance or XIRR evidence.

**Why:** On 2026-10-18 the user explicitly requested an asset-class-wise bridge, not a detailed breakdown.

**How to apply:** Preserve the financial calculation. Transaction evidence remains in its native ledgers; hiding it here must not change or reopen reconciliations.

Show the bridge as a clean asset-class table with one note: “Numbers read from the available history.” Use “Total from available history” for the totals; omit repetitive coverage, estimate and comparison remarks.

**Why:** On 2026-10-19 the user explicitly asked to finalise the bridge without unnecessary remarks, retaining only this history-source indication.

**How to apply:** This is presentation only. Preserve calculation safeguards, missing-value dashes, source evidence and genuine request-failure messages. Do not change records or label partial results as independently verified.

The bridge shares the approved portfolio-estimate valuation policy: independent boundary marks, nearest monthly statements and eligible unchanged-value assumptions. It is not a cash-flow-completeness report.

For a current-date closing boundary, the Bridge must match the dashboard's exact asset-class values and grand total under the same entity scope, including when the displayed dashboard refreshes. Earlier dates remain historical; “Latest dashboard” explicitly selects the current date.

**Why:** The user confirmed that the Bridge should “really always match the dashboard number.” Independent historical quote/NAV calculations are not an acceptable alternative closing source for the current view.

**How to apply:** Share the canonical dashboard calculation, not merely a headline override. Use its already-INR class values without another FX conversion. Preserve dated openings, source evidence and missing-opening safeguards. Never add a balancing asset, invent an opening, change reconciled transactions, or backdate today's values to force historical parity.

**Why:** Keeping the bridge on stricter adapter settings excluded whole classes despite existing approved estimate support.

**How to apply:** Use the same valuation selectors as the portfolio estimate, retain identity/ownership/FX and acquisition guards, and distinguish IIFL from Promoter. Preserve Alternatives categories. Sum actual class values rather than forcing a dashboard target. Do not add assumed expense withdrawals to a valuation-only bridge or allocate the separate coarse April opening across classes.

Balance-only bank imports remain valid evidence for labelled approximate bridge boundaries; they do not establish full transaction coverage.

**Why:** Requiring running-statement coverage excluded already-saved canonical bank balances from the closing bridge.

**How to apply:** Prefer statement-covered boundaries, then eligible dated canonical account balances only in the approved estimate mode. Preserve date, currency, zeros, overdrafts and corrections; never use fallback to bypass conflicting evidence or alter the strict bank-history report.

Current Promoter bridge marks must use the same corrected quote overlay as the dashboard, with the actual quote date retained.

**Why:** Reading stored source value alone made the bridge disagree with the dashboard's market-valued holding.

**How to apply:** Keep pricing read-only, outside the held tenant connection. Do not extend the quote-date rule to unrelated asset classes or replace genuine historical marks with today's quote.

Activity fill grouping is presentation-only and must not reopen or require another reconciliation.

**Why:** The user approved expandable contract-note summaries on 2026-10-18 specifically on the condition that previously reconciled history would remain final.

**How to apply:** Group only exact source-note, security, owner, book, date, currency and action matches; preserve every fill as expandable evidence and keep corrections/reversals explicit. Never delete small trades as though they were rounding differences.

**Why:** Source evidence already persists for portfolio correctness and auditability. Persisting projections would accumulate redundant data and create reconciliation drift.

**How to apply:** Keep rolling-window behavior in queries and presentation, not retention. Distinguish a balance-sheet position carried from the latest uploaded statement from an exact-boundary performance calculation; only the latter requires reconciled movements. Keep each native currency separate and render unavailable values as unknown, never zero.

Alternatives bridge rows use exact dated portfolio snapshots plus the native Alternatives cash-flow ledger. Acquisition cost, latest value, and reported XIRR cannot fill a missing opening or closing boundary; corrections and reversals must resolve before period movements are calculated.

**Why:** Alternatives can contain statement marks, manual valuations, migrated Fixed Income history, and corrected cash flows. Mixing current-only fields with dated evidence would manufacture gains or count transferred history twice.

**How to apply:** Resolve active cash-flow revision chains, preserve contribution/return/income/tax signs, enforce owner/currency/portfolio scope, and reject conflicting same-date snapshot totals. Replace any generic Alternatives report rows idempotently after entity filtering.

The target bridge compares two selected *closing* dates: dashboard-style net worth at the top, each asset class beneath, and a total change matching the net-worth change when coverage is complete. The reference Bridge workbook is a format example only, not historical valuation evidence or a request to import a new snapshot. The user approved building across classes on 2026-09-29, superseding the earlier one-class-at-a-time direction.

**Why:** Treating the workbook as a source of values, or the From date as a prior-day opening, would produce the wrong comparison. The earlier phased direction was given before the user explicitly approved the complete bridge.

**How to apply:** For each selected date use the most recent uploaded holdings/mark on or before it, carrying that position until the next statement even if a cash flow intervenes. Reprice from a public dated source where available; otherwise use the saved mark and the selected day's dated FX. The bridge answers how much net worth changed: each class contributes closing minus opening, and class contributions must sum to the net-worth change. Do not gate this arithmetic on return-report completeness or present return measures in the bridge. Never project today's value backward. Internal transfers must offset between classes. A missing first statement remains unknown, not zero. For a To date of today, verify class-level Dashboard values and the headline before calling the dated change reconciled.

For the April 2026 opening only, the user explicitly approved using the following early-April wealth-register statement as the *working* first-day opening estimate despite the six-day gap. This is an assumption, not an exact historical mark.

**Why:** No complete statement exists at the prior month-end, and the user preferred an explicit approximate opening over blocking the bridge. The reported class totals reconcile at the statement date but do not prove the same values on the effective opening date.

**How to apply:** Retain the actual report date and a separate effective date; label the opening estimated. Never rewrite dated position evidence, invent missing cash movements, assume the source's coarse classes map to finer app classes, or use the estimate as proof of period performance. This future-statement exception does not extend to other periods.

Validate bank-statement transaction completeness and each running balance before using extracted period totals.

**Why:** First-page and continuation-page table positions differ; a fixed page cutoff can silently omit transactions while still finding the opening and closing balances.

**How to apply:** Check contiguous transaction numbers where supplied, distinguish debit and credit columns by layout, calculate in exact decimal units, and reconcile every running balance plus the statement summary. Statement generation dates do not replace transaction dates or establish an earlier opening boundary.
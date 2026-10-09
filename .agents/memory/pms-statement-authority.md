---
name: PMS statement authority
description: Holdings valuations and original capital have different authority; importing one must not redefine the other.
---

Initial investment is stable across monthly reports. A holdings report can update valuation and securities cost, but cannot establish or replace original contributed capital. Distinguish additional contributed capital from the initial contribution.

For Roha monthly statements, use the first-page account summary and check for investor dividend payouts; do not extract underlying securities' buy/sell transactions as investor cash flows.

**Why:** The user explicitly directed that these trades are internal to the fund and unnecessary for this statement review.

**How to apply:** Keep extraction scoped to the account summary and actual investor payouts. A dividend received internally by the fund is not evidence of a payout to the investor.

**Why:** A holdings-cost column was interpreted as invested capital and swapped with market value. An account-performance statement and a holdings report describe different financial quantities, despite referring to the same mandate.

**How to apply:** Preserve confirmed initial capital across the tenant-scoped mandate/owner/currency history. Treat ambiguous legacy capital as unverified; never silently promote it. Conflicting explicit initial amounts require review. Do not erase legitimate additional corpus when carrying initial capital forward.

Do not loosen monetary reconciliation tolerance in proportion to account size.

**Why:** A low-resolution screenshot can produce small digit errors in otherwise plausible large totals. Cost plus unrealised gain must agree with the closing market value; a percentage-based tolerance can silently accept those OCR mistakes.

**How to apply:** Keep review evidence attached to its file and use a small absolute monetary tolerance. An unreadable or unreconciled report should remain blocked rather than be made plausible by guessing or swapping columns.

Some complete manager holdings reports print exact Grand Total cost and market value but leave the Grand Total unrealised-gain cell empty. A provenance-labelled gain calculated as market value minus cost is acceptable only when all source section totals independently reconcile to that Grand Total and complete-page evidence is present.

**Why:** Rejecting an otherwise complete report because its publisher omits one redundant cell prevents historical valuation imports, while accepting a difference from an editable value or partial page would hide extraction errors.

**How to apply:** Derive only from the original report's reconciled figures, not the review form or rounded investment-summary capital. Preserve contributed capital separately; keep missing pages and conflicting subtotals blocked.

Continuity warnings require a deliberate explanation, not silent acceptance. Compare both neighbours for backdated reports and account for recorded contributions and withdrawals before flagging value changes.

**Why:** Large movements can be real, and missing reports may be intentional. Confirmation acknowledges a discrepancy; it does not repair a gap, certify complete cash-flow history, or override inconsistent totals and conflicting initial capital.

**How to apply:** Recheck against current tenant/owner/currency-scoped history when saving. Bind confirmation to the actual figures, source file, reviewer and history; store the explanation with the new statement. Do not treat temporary corpus projections as independent monthly reports.

Use the full earlier dated cash-flow table with the newest independent closing valuation. A newer holdings-only report does not erase earlier cash flows or make its closing value another investment.

**Why:** The user expects a complete historical performance report to supply the investment history for subsequent holdings reports. A stored or weighted reported return is not the new month's calculated XIRR.

**How to apply:** Keep statement-reported returns attached to their actual dates. Missing extracted rows or unreadable rows prevent a complete calculated result; corrected/reimported evidence can resolve them. Combine portfolios only with matching terminal dates and calculation currencies.

Large monetary values must not use PostgreSQL single-precision real when preserving paise matters.

**Why:** A regression fixture lost fifty paise on a crore-scale closing valuation. Widening numeric precision prevents future loss but cannot reconstruct amounts already rounded in old records.

**How to apply:** Re-import authoritative source statements to repair already-rounded figures; never adjust historical amounts by guessing.

Adding calculated XIRR must preserve independently reported returns for other PMS mandates without complete ledgers.

**Why:** A calculated-only display hid every other fund's existing statement XIRR while addressing one fund's history. The user explicitly requires item-specific fixes not to suppress other items.

**How to apply:** Prefer a usable calculation, otherwise show the dated statement return with its original label. Keep indicative value-weighted summaries distinct from a cash-flow-calculated portfolio XIRR, disclose missing coverage, and test mixed-coverage portfolios together.

Treat absent saved PMS cash flows as an extraction or retention gap to investigate, not evidence that the manager's statement lacks history.

**Why:** The user clarified that their fund-manager statements always provide cash-flow history. This is a user-supplied source expectation, not an independent verification of every document.

**How to apply:** Check the complete original statement and retained earlier reports before attributing missing history to the source. Distinguish history available in documents from history successfully extracted and saved; never invent transactions to bridge that gap.

Finding headline returns or a few flows in PDF text does not establish cash-flow extraction coverage.

**Why:** Manager PDFs can mix selectable summary text with image-only cash-flow tables and later continuation pages. A text-first success shortcut misses those tables while appearing successful.

**How to apply:** Independently account for every supplied page, retain review coverage with the signed source evidence, and keep failed/partial extraction visibly distinct from a complete history. Never let posted flow values replace reviewed source facts.

Historical statement rows must keep source holdings cost, contributed capital, and calculated XIRR separate. A dated XIRR belongs to one effective closing snapshot, not every upload with the same report date. A correction to a holding's market value changes the read-time closing value while preserving any unallocated amount in the original statement headline.

**Why:** Historical uploads exposed original capital in the cost column and implied an incorrect gain. Date-only lookup can attach a newer upload's XIRR to an older duplicate; replacing a headline with the sum of corrected holdings can discard legitimate residual value.

**How to apply:** Show retained holdings cost as the basis for statement unrealised gain without changing capital or cash flows. Bind historical XIRR to its terminal snapshot and label it separately from a manager-reported return. Preserve the uncorrected headline residual when applying explicit holding-value corrections.

Repeated cash-flow tables are not additional contributions, but repeated identical rows within one table can be separate real movements. A complete newer extraction for a reporting date replaces its earlier partial extraction.

**Why:** Counting every document repeats history; reducing all rows to a unique date/type/amount key silently loses valid duplicates. Carrying an older failed extraction into a complete same-date re-import leaves XIRR blocked after its evidence is repaired.

**How to apply:** Require the greatest same-row multiplicity from an authoritative table, not the sum across repeated reports. Reconcile to distinct active ledger rows (including correction lineages) and select the newest valid extraction per report date.
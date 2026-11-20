---
name: 360 ONE annual report evidence
description: How to interpret historical IIFL / 360 ONE Portfolio Analysis Reports safely.
---

The user stated on 2026-11-18 that the IIFL investments with identical displayed purchase dates were purchased more than four years earlier. Their exact acquisition dates remain unconfirmed.

The user also reported that these purchase dates were correct previously. Treat the changed display as a reported regression, not simply missing original data; the specific event that displaced the correct dates has not been established.

For recovering IIFL dates, the user asked to enter the known dates manually on the affected holdings.

**Why:** The retained reports establish that investments existed but don't establish their original purchase dates; restoring the entire live database would affect unrelated work.

**How to apply:** Treat the entered date as an audited holding correction, not a new trade. Preserve the date through valuation refreshes and leave unknown dates unresolved rather than guessing.

The user explicitly confirmed that no fresh upload preceded the incorrect dates. Do not attribute this incident to a new import. Treat it as a reported data-integrity regression and distinguish changed stored data from incorrect read-time date selection before naming the cause.

On 2026-11-18, the user placed the last correct display only “a few days ago” (approximately mid-November 2026, not an exact date). Do not assume the reported regression happened in October merely because an October audit snapshot already contains the currently incorrect source date.

**Why:** A recent valuation date cannot represent these original purchases. Preventing future import mistakes does not recover the existing acquisition dates.

**How to apply:** Investigate retained original acquisition evidence and prior saved dates before requesting re-entry. Do not infer a common purchase date or rewrite financial history from the approximate age.

360 ONE Portfolio Analysis Reports can show an as-of date distinct from their later print date. A financial-year report may contain dated managed-account or AIF holdings, a transaction statement with opening balances and sales, a separate cash-flow statement, and tax-withholding corporate actions. Sparse annual marks do not establish monthly history.

**Why:** The transaction and cash-flow sections can refer to the same economic event, while a year's opening balance represents earlier capital rather than a new contribution. Tax deductions can appear as separate lines. Automatically combining these numbers would double-count flows or invent a return; even an "Equity" report category can contain AIF funds rather than ordinary shares.

**How to apply:** Preserve original reports and exact dated row evidence, check the detailed-holdings date against the cover as-of date, and require explicit owner, asset identity, and event reconciliation before any values or cash flows enter a performance ledger. Do not route older reports through current-holdings imports.

IIFL owner suggestions are not confirmed ownership. Require explicit row-level review, and preserve same-named securities and broker cash balances separately for different owners.

**Why:** The user reported trust holdings saved under another owner and a broker cash entry visible for only one of two owners. A family report title or shared custodian name is not evidence that the positions share an owner, and a missing cash row does not authorize copying another account's balance.

**How to apply:** Keep source owner evidence separate from the reviewed selection. Repair existing records only against confirmed source evidence; never manufacture the missing account balance. Across all current import paths, collapsed aggregates and detailed holdings must not coexist without an explicit coverage review.

Protected historical statements must be decrypted only for parsing; preserve the original upload as document identity and audit evidence.

**Why:** PAN-based decryption changes the PDF bytes. Fingerprinting a decrypted preview while retaining an encrypted original would make confirmation and duplicate detection inconsistent.

**How to apply:** Authorize the tenant before automatic PAN lookup, keep password retries bound to the selected file, and use original bytes for fingerprinting and archiving. Never retain entered passwords with report records.

Monthly reports may omit a cash-flow section while retaining dated holdings and a transaction-period no-data notice. Such omission establishes neither zero cash flows nor a complete ledger.

**Why:** Actual monthly client reports use two-digit period years and share a family-name heading across distinct client owners. Their cash-equivalent table can contain a negative broker balance plus a separate positive bank-account balance; the subtotal is not the broker balance.

**How to apply:** Resolve ownership from the client/account section, preserve each signed cash line separately, and distinguish absent sections from printed no-data notices. Reconcile all supported holding categories, but never overwrite newer saved valuations with an older report or promote archived monthly evidence into XIRR automatically.

Monthly layouts can put Direct Equity and Managed Accounts Equity on the same physical page, and can either include or omit a cash-flow section. A no-data notice can coexist with actual dated rows in the PDF text.

**Why:** A real monthly report failed when the first share-table header was interpreted as a managed-account header. Its cash-flow section also made the reader misclassify its monthly holdings as the narrower annual layout.

**How to apply:** Scope headers and subtotals to each table section, retain the source's direct/unlisted distinction, and recognise monthly holdings independently of cash-flow presence. Preserve readable dated rows even when template no-data text exists; require quantities, costs, section values and the full monthly portfolio total to reconcile before archiving.

A monthly cash section may contain only numbered bank accounts, without a broker-cash row.

**Why:** A genuine monthly report printed a bank-only cash balance that reconciled to both the cash summary and full portfolio; requiring a broker row incorrectly rejected that evidence.

**How to apply:** Accept separately identifiable bank rows within the printed cash section, including explicit zero or negative balances. Require unique account labels, readable signed balances, the section subtotal, the cash summary and full portfolio reconciliation. Never invent a broker row or infer missing cash from a residual.

Recognised 360 ONE client reports must use the same verified financial extraction in both current-holding review and historical archival. A failed recognised report must not bypass reconciliation through an AI fallback.

**Why:** A report that passed the historical reader still produced an empty result through the separate current-statement AI path. Fixing only one entry path did not fix the user's upload.

**How to apply:** Reuse reconciled dated positions in current review, preserve separate bank identities, and leave workspace ownership unselected. Show explicit client-level owner evidence only as a review hint, never infer it from a family title or assign it automatically. Other document formats may retain their existing extraction path.

Current IIFL statements refresh values of existing investments; they are not additional investments or capital contributions. Preserve original cost, ownership, quantity basis and purchase date.

**Why:** The user explicitly clarified that the uploaded positions were existing investments with updated values. Legacy Wealth Register rows can use one aggregate unit while the statement reports millions of fund units; substituting the statement NAV into that unit basis creates incorrect totals.

**How to apply:** Require reviewed owner-scoped links to existing positions and derive any displayed price using the existing unit basis. Never add unmatched investment rows through statement confirmation. Permit explicit audited archival of erroneous statement copies only after checking identity, valuation and bound history; retain the rows and evidence, and exclude reviewed archives consistently from current totals. Missing statement positions do not prove a sale.

The update-only investment rule must not force broker cash into a fund. Offer a separately reviewed Cash destination; a missing broker balance may be recorded as signed cash, not as investment capital or a bank account.

**Why:** The user could not confirm a report because its negative broker balance had no original cash destination. Investment-only selection and non-negative investment-value validation incorrectly blocked the whole review.

**How to apply:** Keep broker cash separate from numbered bank balances and funds, review its owner explicitly, retain signed dated balances and audit evidence, and never create contributions or XIRR valuation marks from broker cash.

An approved owner-only repair preserves every saved amount, quantity, date and source. Apply a reviewed multi-row repair atomically with an audit trail; do not silently migrate separately owner-bound financial history.

**Why:** Approval to correct ownership does not authorize replacing newer saved values with older statement values or changing linked cash flows, trades or valuation history.

**How to apply:** Validate the target legal owner within the workspace, review the complete selected batch, recheck versions, and reject if owner-bound history needs a separate reconciliation. Keep source rows and prior corrections intact.

Owner repair must serialize with history-producing importers, not only holding editors. Missing per-holding trade links do not prove the absence of associated history.

**Why:** History-only imports can intentionally retain book and owner identity without a current-holding link. A holding-only history query can therefore permit a transfer that strands recorded history under the old owner.

**How to apply:** Use the importer's existing book-level lock and inspect its actual destination evidence. Prefer a conservative book-wide rejection over assuming unlinked history is unrelated.
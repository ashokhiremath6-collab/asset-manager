Cost-only corrections must agree with the protected position baseline while preserving the protected transaction evidence and live market valuation.

**Why:** A confirmed purchase-price replacement can correct XIRR cash flows while an older imported cost remains in holding summaries. Updating only the display without reconciling the protection baseline can then make future statement uploads reject the same approved position.

**How to apply:** Restrict each repair to the explicitly approved position, owner and source facts; retain originals as audit evidence, update cost and unrealized gain consistently across shared reads, and let subsequent explicit cost corrections take precedence. Never infer this approval for other holdings.
---
name: Production reconciliation finality
description: Scope boundary for portfolio integrity reviews and subsequent approved repairs.
---

Reconciled positions in production are final. A portfolio integrity review does not authorize re-reconciliation; subsequent repairs must be confined to the exact review items and actions the user approves.

User-confirmed manual reconciliation supersedes earlier repair proposals and unanswered questions about that position.

**Why:** On 2026-10-08 the user manually reconciled a position previously under investigation and supplied a screen showing reconciled history and a calculated XIRR.

**How to apply:** Leave the newly confirmed history unchanged. Do not replay an older proposed repair or treat earlier missing information as an outstanding blocker; inspect the latest saved history if further verification is needed.

Protect confirmed transaction history and position associations without freezing live market valuations.

Confirmed Direct Stocks repairs must have enforced protection at the write/import boundary, not just a successful calculation or a “matched” label.

**Why:** The user reported repeated recurrence after reconciliation and explicitly required the confirmed outcome to be hard-wired.

**How to apply:** Protect only the approved positions; reject stale replacements, preserve superseded audit evidence, and require explicit approval for changes to confirmed history. Keep live prices and genuine later transactions available.

The initial reconciliation-protection scope is Direct Stocks only. Finish its protection and necessary verification without adding adjacent financial repairs or widening protection to other asset classes.

**Why:** The user explicitly chose Direct Stocks first and subsequently repeated that the work must stay confined to that approved task.

**How to apply:** Use the existing confirmed history as the baseline; stale imports and retired versions must not replace it. Do not treat this protection request as approval for ownership cleanups, new reconciliation work or changes to production records.

Approval of a staged repair authorizes only the named stage, not the remaining action plan.

**Why:** The user repeatedly required work to stay confined to the requested stage, including the covered-history calculation change.

**How to apply:** Complete only that stage and its targeted verification. Do not begin individual history repairs, broader audits or adjacent improvements without separate approval.

**Why:** On 2026-10-08 the user reported that reconciled positions appeared to change automatically and asked for protection against recurring reconciliation errors.

**How to apply:** Any reconciliation-lock design must prevent imports, superseded records and automatic identity matching from replacing approved history. Keep genuine new transactions and dated market-price/NAV updates separate from changes to the approved baseline; changing XIRR with a new dated valuation is not itself a reconciliation failure.

For the reviewed HDFC Flexi Cap history, an expected further SIP was initially unconfirmed. The user subsequently supplied statement evidence, confirmed the otherwise absent folio identity, and approved adding only that new installment.

**Why:** The user distinguished actual purchases from an installment that "should have" occurred. Treating a recurring pattern as execution would invent units and investment cash flows.

**How to apply:** Keep confirmed history separate from expected SIPs. Require executed purchase facts or statement evidence and explicit folio confirmation before adding one. An approved new installment authorizes its transaction and corresponding balance increment, not replacing earlier purchases or reconciling their immaterial amount differences. Preserve the original reconciled snapshot and obsolete-history exclusion, and apply the addition atomically with a durable receipt so it cannot repeat.

**Why:** The user explicitly required a read-only, one-time review before approval and prohibited re-reconciling anything outside the approved list.

**How to apply:** Separate detection from mutation. Preserve transaction evidence and correction chains, distinguish missing references from valid exited history, and compare the reviewed financial facts again before applying any approved repair. Calculation changes do not authorize rewriting reconciled units, balances, or unrelated history.

Continue through the existing agreed integrity list one repair at a time. Do not repeatedly request permission to review the next item.

**Why:** The user explicitly said the review was already approved and corrected repeated review-approval prompts.

**How to apply:** Investigate the next unresolved listed item directly. Ask only for missing financial facts or approval of a specific repair that is not already authorized; a cancelled planning task does not cancel this direct repair workflow.

The user approved separate closed-history treatment only for the reviewed fully exited liquid ETF cycle. This authorizes retaining that ledger independently of current holdings, not editing transactions, relinking it to a current position, reopening a holding or changing a balance.

**Why:** The user explicitly approved this treatment only as the first individual step. The remaining integrity items and broader XIRR/summary changes have not been approved.

**How to apply:** Check the exact records against the original review before acting. Do not extend this approval to other missing-reference histories or interpret it as blanket approval for the later calculation changes.

The reviewed Coromandel Engineering position is fully exited. Do not recreate a current holding or link the sale to another current position merely to resolve its missing reference.

**Why:** The user explicitly confirmed that the sale disposed of the entire holding.

**How to apply:** Separate confirmed exit status from evidence for dated acquisitions and XIRR. Exit confirmation alone does not authorize inventing purchase facts.

The user subsequently supplied and confirmed the acquisition details and approved this Coromandel closed-history repair only. Use those confirmed facts as explicitly labelled read-time historical evidence, bound to the unchanged original sale and ownership; preserve the original cost/gain fields as audit evidence rather than competing active calculations.

**Why:** The user authorized this individual repair while requiring current positions and balances to remain final. A calculation repair must not silently become a new holding, financial rewrite or permission to resolve other items.

**How to apply:** Fail closed if the source or correction chain changes, keep the history separate from later entries, and distinguish removal of the missing-purchase blocker from availability of mid-holding-period prices. Do not claim production resolution until the updated code is published and live behavior is verified.

The reviewed Dr Agarwals sales fully exited a separate older position; they are not reductions of the reconciled current positions.

**Why:** The user explicitly confirmed this separation. Matching sale and purchase quantities across different original holding references does not authorize combining their history.

**How to apply:** Keep the exited sales separate from current positions and the separately reviewed purchase. Obtain acquisition evidence or explicit item-specific assumptions and repair approval before changing its historical calculation; saved sale average costs are not dated purchase evidence.

The user said the older Dr Agarwals acquisition history is unavailable and approved an assumed purchase date together with the sales' recorded average cost for this closed position's estimated calculation. These are disclosed assumptions, not verified acquisition evidence.

**Why:** The user explicitly requested a presumed date and separately approved the recorded-cost estimate instead of supplying purchase evidence. Treating either assumption as verified history would misstate the certainty of the return.

**How to apply:** Label this position's gain and XIRR as estimated, and retain that disclosure in any aggregate containing it. Apply only to the reviewed unchanged sales; do not reuse another position's purchase, imply complete dividend/fee coverage or conceal the assumptions in verified returns.

The user separately approved associating the corrected Dr Agarwals purchase with its matching existing reconciled position, for history calculations only.

**Why:** The approved purchase's missing original reference must not create another investment or reduce the separately confirmed exited history. This approval is an association, not permission to adjust holdings or the retained cost-rounding difference.

**How to apply:** Count the effective corrected purchase once, preserve the full original correction/reversal chain and fail closed if the approved source or target facts change. Keep the other current position and estimated closed cycle separate.

The reviewed Digital India Regular IDCW fund is still held, and the user confirmed its saved folio identity. Its absent register row must not be treated as a full exit. The user explicitly confirmed that the supplied current unit balance is exact, not rounded, and approved restoration plus history association only.

**Why:** The user expressly confirmed continuing ownership after the read-only review found no matching register position, then approved the specific restoration while preserving and disclosing the history differences.

**How to apply:** Restore only this approved position and its history continuity. Preserve the confirmed current figures separately from retained transaction evidence; never invent a redemption, fee or purchase, describe the discrepancy as rounding, or label its XIRR verified merely because its reference is repaired.

On 2026-10-12 the user explicitly approved ignoring Digital India's approximately 0.971-unit terminal difference as a calculation blocker, without changing the confirmed holding or transactions.

**Why:** The user instructed: “0.971 unit difference is to be ignored.” This supersedes the earlier blocker for that individually reviewed fund only, not reconciliation checks generally.

**How to apply:** Permit the unchanged approved Digital India history and restoration receipt to pass the terminal-unit comparison; retain recorded historical units and disclose the exception. Changed source evidence, other funds, missing cash flows and switch-link gaps remain subject to their existing checks.

The user clarified that the reviewed HDFC Overnight position retains a small balance after the original April purchase and subsequent switches; the removed entry must not be interpreted as a fully exited investment. They subsequently confirmed the workbook's owner/folio identity and approved the exact source-fund history replacement plus residual restoration.

**Why:** Although the selected answer described an exit or switch-out, the accompanying financial explanation explicitly stated that units remain.

**How to apply:** Keep this approved replacement restricted to the reviewed source-fund entries and residual position. Preserve originals and already-retired correction chains; keep confirmed purchase cash paid separate from statement net allocation without inventing a fee breakdown. Derive the residual lot cost from its single purchase rather than the deleted snapshot. Do not create bank credits, destination units or verified combined-fund returns: source switch descriptions alone do not prove existing destination links.

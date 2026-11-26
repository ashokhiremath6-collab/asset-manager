---
name: Private-equity dated evidence
description: Why private-equity historical reporting requires exact fund marks and explicit movements rather than cumulative register metrics.
---

Statement import identity must be reviewed independently from extracted investment and investor labels. A missing match is not permission to create another investment or entity. A selected existing target retains its saved name, owner and established inception date; a new investment requires deliberate creation.

**Why:** An SOA used a formal scheme/class name and an expanded investor name while the register used shorter names. Exact-match fallthrough created a second position rather than updating the first, and the new row contained capital figures but no NAV.

**How to apply:** Keep preview read-only, require a reviewed destination for unmatched rows, validate targets inside the workspace, and never fuzzy-merge owners or scheme classes. Recognising minor name variations and suggesting existing matches is required; see [Import name variations](import-name-variation-policy.md). Missing extracted NAV preserves the existing current value; commitment and called capital never substitute for NAV. Existing duplicates require separately reviewed source evidence before correction.

A statement's unit face value is not a market price, and its statement date is not a NAV date unless a valuation is actually reported.

**Why:** A capital-account SOA can show units allotted at par, contributions and a reporting date without reporting any current valuation.

**How to apply:** Do not manufacture current value from units multiplied by face value or promote an existing value to the statement date. Preserve the previously recorded valuation and its provenance until an explicit dated NAV is supplied.

Private-equity history must use exact dated fund valuations and explicit cash flows in each fund's native currency. Never derive period movements or boundary values from commitment, called capital, cumulative distributions, TVPI, DPI or reported XIRR.

**Why:** Register fields are cumulative snapshots and do not establish when calls or distributions occurred, what portion of a distribution is income versus returned capital, or what the fund was worth at an earlier boundary. Reported fund ratios also cannot reconstruct the underlying cash-flow ledger.

**How to apply:** Preserve exact statement marks, corrections and reversals. Require both period boundaries, and reconcile today's mark to current NAV. Classify only explicit contribution, capital-return, income and tax events; disclose unknown distribution completeness. Keep native currencies separate and retain historical evidence for removed funds without treating removal or realized status as proof of zero.

User-entered latest-entry dates are bookkeeping metadata, not new statement or valuation evidence.

**Why:** The user requested a date box for the latest entry without supplying a new statement or asking to change financial values.

**How to apply:** Retain uploaded statement dates separately. Never turn a date-only edit into a dated NAV observation or new cash flow.

Private Equity must use the same statement columns and entry controls as Alternatives, backed by separate fund accounting records.

**Why:** The user explicitly approved separate PE capital setup, detailed distributions and tax allocations rather than mixing the two investment sections.

**How to apply:** Reuse the entry interface and validation contracts, preserve existing PE cash-flow history, and keep opening capital separate from cash transactions. Link or replace an existing receipt rather than recording it twice. New PE entries belong in the page's Add / update workflow; fund details provide review and corrections.
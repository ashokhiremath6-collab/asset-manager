---
name: Redemption statement identity
description: Broker transaction reports and CAS holdings can use different scheme labels and folio suffix formats.
---

Broker redemption reports can append a numeric slash suffix to a folio while the corresponding CAS holding records only the base. Scheme names may also use older or expanded marketing names.

**Why:** Actual transaction and CAS evidence disagreed in these presentation details while referring to the same owner and base folio. Rejecting all such differences blocks legitimate redemptions; silently stripping suffixes can merge unrelated identities.

**How to apply:** Permit a numeric base/suffix variation only as an explicitly reviewed candidate with matching owner PAN. Never equate two different suffixes or use name similarity as authoritative identity. Preserve both source evidence and the holding's canonical identity. Bank statements remain independent: recording a redemption must not manufacture a bank credit.

Fully exited positions belong in transaction history, not the current holdings statement.

**Why:** The user explicitly requested that sold positions disappear from holdings while retaining a reference in the transaction statement. Deleting the underlying holding would lose the link needed for audit and corrections.

**How to apply:** Hide exhausted positions for presentation only; retain ledger and source records. Do not hide unknown units, genuine fractional residuals, or unreconciled cost/value merely because a displayed number rounds to zero.

Transaction discovery should cover all retained dates by default, independently of the gain-statement period.

**Why:** A current-financial-year default made older exits appear absent even though their permanent ledger records remained intact. Expanding search must not silently expand gain calculations or entity access.

**How to apply:** Keep an explicit all-dates versus statement-period search choice, preserve entity/workspace scoping before searching, and leave the gain-statement interval unchanged.

Sectioned gain reports can put subscriptions and outflows on the same row under two repeated “Trxn.Type” headers. The redemption is the outflow-side date, units, printed proceeds and NAV; treating the sheet as holdings produces false zero-valued positions.

**Why:** Broker outflow reports can contain a three-decimal indicative NAV that differs slightly from proceeds ÷ units, and can repeat an identical redemption row without a distinct transaction identifier.

**How to apply:** Detect sectioned outflows before holdings parsing; retain printed proceeds rather than recalculating from displayed NAV. Permit only immaterial NAV display discrepancies, and fail closed with the source row numbers when two economic rows have identical identity, date, units and proceeds. Never silently deduplicate them.

Older Short Term Fund register rows may have no stored folio or ISIN even when a broker's redemption workbook provides both. Such a row can be offered for explicit manual review only when its owner has the same verified PAN and its normalized scheme name agrees; it must never be auto-selected.

**Why:** Treating the workbook as a fresh holdings snapshot creates false zero-valued positions; refusing every otherwise plausible sale solely because the legacy register lacks folio evidence prevents legitimate redemptions.

**How to apply:** Route recognized redemption workbooks from Short Term Funds to the transaction review. Reject known identity conflicts, require the user to check the statement folio against source records when the register lacks it, and preserve the original row plus transaction ledger after a full exit.
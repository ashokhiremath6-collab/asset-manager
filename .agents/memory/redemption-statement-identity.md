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
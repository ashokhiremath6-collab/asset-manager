---
name: Redemption statement identity
description: Broker transaction reports and CAS holdings can use different scheme labels and folio suffix formats.
---

Broker redemption reports can append a numeric slash suffix to a folio while the corresponding CAS holding records only the base. Scheme names may also use older or expanded marketing names.

**Why:** Actual transaction and CAS evidence disagreed in these presentation details while referring to the same owner and base folio. Rejecting all such differences blocks legitimate redemptions; silently stripping suffixes can merge unrelated identities.

**How to apply:** Permit a numeric base/suffix variation only as an explicitly reviewed candidate with matching owner PAN. Never equate two different suffixes or use name similarity as authoritative identity. Preserve both source evidence and the holding's canonical identity. Bank statements remain independent: recording a redemption must not manufacture a bank credit.
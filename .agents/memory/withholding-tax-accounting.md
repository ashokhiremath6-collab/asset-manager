---
name: Withholding tax accounting
description: Gross, withheld, and net treatment for Singapore income payments and tax reporting
---

Interest and dividend records with withholding must preserve gross income, tax withheld, jurisdiction, and net cash received as one internally consistent economic event. Performance cash flow uses the net receipt; tax reporting presents gross, withheld, and net.

**Why:** recording gross as the performance cash flow overstates return, while recording only net loses the evidence needed for tax statements. Separate unrelated rows can drift or be partially edited.

**How to apply:** derive net as gross minus withholding on the server for both Alternatives and LRS history. Re-run the derivation on edits, keep the event tenant-scoped, exclude reversed/superseded ledger evidence, and group reports by native currency without conversion.

Widening monetary storage does not recover precision already lost in older records. Database consistency checks and XIRR validation must accept the same legacy rounding, scaled against gross income and withholding rather than only the remaining net.

**Why:** promoted float32 evidence can remain valid in the database yet be wrongly rejected by a stricter performance reader, particularly when tax consumes almost all of the gross income.

**How to apply:** retain strict server-side derivation for new entries, but include promoted legacy-decimal fixtures whenever changing monetary storage or validation.
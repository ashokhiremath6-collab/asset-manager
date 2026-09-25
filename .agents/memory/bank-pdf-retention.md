---
name: Bank PDF retention
description: Approved removal of redundant bank PDFs without deleting financial history or obscuring source provenance.
---

The user explicitly approved permanent removal of redundant bank-statement PDFs after complete replacement coverage is verified. Preserve extracted transactions, dated balances, source hashes and filenames, and the removal audit evidence.

**Why:** Frequent overlapping statements otherwise accumulate unnecessary original files. This permission concerns bank PDF copies, not financial records or a general vault deletion policy.

**How to apply:** Require a retained replacement for the same account and currency covering the full old statement period, with matching financial evidence and reconciled daily closes. Keep partial overlaps, incomplete final days and conflicts. Retain an honest link to the replacement; never serve it under “original PDF.” Re-uploading an already replaced source must not accumulate new balance records. Future replacements must preserve earlier audit receipts and resolve to a still-retained original.

Some bank "Detailed Statement / Transactions List" exports omit the requested statement period entirely. Their first and last transaction dates are only narrow, inferred coverage; they do not certify a full financial year or a complete replacement PDF.

**Why:** Printed running balances can validate the listed transactions but cannot prove what was omitted before the first or after the last row.

**How to apply:** Infer an opening balance only from the first reconciled row and limit the record to the first-through-last listed dates. Never let a transaction-list-only source or replacement qualify for automatic bank PDF removal.
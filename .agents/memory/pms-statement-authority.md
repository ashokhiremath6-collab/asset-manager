---
name: PMS statement authority
description: Holdings valuations and original capital have different authority; importing one must not redefine the other.
---

Initial investment is stable across monthly reports. A holdings report can update valuation and securities cost, but cannot establish or replace original contributed capital. Distinguish additional contributed capital from the initial contribution.

**Why:** A holdings-cost column was interpreted as invested capital and swapped with market value. An account-performance statement and a holdings report describe different financial quantities, despite referring to the same mandate.

**How to apply:** Preserve confirmed initial capital across the tenant-scoped mandate/owner/currency history. Treat ambiguous legacy capital as unverified; never silently promote it. Conflicting explicit initial amounts require review. Do not erase legitimate additional corpus when carrying initial capital forward.

Do not loosen monetary reconciliation tolerance in proportion to account size.

**Why:** A low-resolution screenshot can produce small digit errors in otherwise plausible large totals. Cost plus unrealised gain must agree with the closing market value; a percentage-based tolerance can silently accept those OCR mistakes.

**How to apply:** Keep review evidence attached to its file and use a small absolute monetary tolerance. An unreadable or unreconciled report should remain blocked rather than be made plausible by guessing or swapping columns.
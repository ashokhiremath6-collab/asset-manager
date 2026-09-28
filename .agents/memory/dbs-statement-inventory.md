---
name: DBS statement inventory
description: How to count monthly DBS statement coverage without conflating PDF copies, owners, and reconciled imports.
---

Count a DBS monthly statement by the owner and portfolio printed inside the PDF plus its as-of date, not by filename or the calendar month alone. Distinguish byte-identical copies from separately exported PDFs with identical financial content. Keep available local PDFs, retained production documents, history-only snapshots, and reconciled snapshots as separate states.

**Why:** Multiple PDFs for one person's month can be duplicate exports, while two people can have different statements dated the same day. Parsing a file does not prove it was imported; a retained opening or late-starting statement can be history-only even when a subsequent month reconciles.

**How to apply:** Build owner/month inventory from printed portfolio/customer identity; compare statement contents before suppressing copies. Check live document, snapshot, and ledger metadata before claiming an upload is saved or a continuous history exists. Do not delete retained source PDFs merely to deduplicate a report.
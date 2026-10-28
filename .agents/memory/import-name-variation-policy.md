---
name: Import name variations
description: User-required recognition of minor investment and owner name variations without duplicate creation or unsafe financial merges.
---

Across asset imports, minor name variations must be recognisable as possible existing records rather than causing errors or defaulting to new investments or owners.

**Why:** The user explicitly corrected overly literal name matching after a statement's formal investment name and expanded investor name caused a duplicate instead of an update.

**How to apply:** Recognise case, spacing and punctuation differences, spelling variants, abbreviations and previously approved aliases when suggesting existing matches. Use reliable identifiers such as PAN, folio, ISIN and account identity to confirm ownership and investment identity. Name similarity alone must not silently merge different people, fund schemes, classes or positions. Present genuine ambiguity for clear review, retain accepted aliases and never default an unmatched import into creation.

Shared recognition must not become a generic financial upsert. Keep each asset's native statement, snapshot, transaction and valuation processes separate. Review unresolved names before the first write; preserve stronger identifier-bound review receipts rather than rewriting their contents. Retain original ownership descriptions, including percentages, when associating an owner.

**Why:** The user's requirement spans all importers, but explicitly preserves independent asset processes. A name-recognition fix must not alter quantities, costs, legal ownership shares, dated marks or protected transaction history.

A missing investor assignment can masquerade as an unrecognised company even when its ISIN matches. Diagnose ownership before weakening security matching or asking for another upload.

**Why:** A named broker note saved as unassigned searched only unassigned positions and missed a renamed company's correctly identified holding. Short and expanded investor names also existed as separate profiles, so name similarity could not safely select an owner.

**How to apply:** Keep named-client evidence from silently becoming unassigned. Recover already-saved notes through an explicit, tenant-scoped owner review bound to confirmation; retain broker names and all economics, audit the association, and never substitute a different already-assigned owner.

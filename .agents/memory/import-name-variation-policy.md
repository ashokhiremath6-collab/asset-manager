---
name: Import name variations
description: User-required recognition of minor investment and owner name variations without duplicate creation or unsafe financial merges.
---

Across every statement reader, interactive review of unfamiliar names, categories, identifiers and document layouts is the normal recovery path. Check other identifiers before treating a name/title mismatch as a different entity. Preserve readable extracted data and ask where it belongs; do not substitute a blanket block or mandatory manual transcription.

Try layout-preserving or visual reading when PDF text loses column meaning or essential valuation fields. Do not route an Alternatives valuation through PMS-only document acceptance or cash-flow completeness requirements.

**Why:** The user reiterated on 2026-11-26 that this applies beyond Alternatives: public users must resolve statement variations without repeated backend fixes. PDF drawing order can also reverse total NAV and per-unit NAV. Manual-entry recovery alone does not meet the requirement.

**How to apply:** Show proposed associations and conflicting clues, permit explicit correction/confirmation, and audit the decision. Stop unsafe duplicate or destructive overwrite operations with their specific consequences, while keeping tenant/access and essential-data safeguards. Use manual transcription only when essential source details really cannot be read.

Across asset imports, minor name variations must be recognisable as possible existing records rather than causing errors or defaulting to new investments or owners.

**Why:** The user explicitly corrected overly literal name matching after a statement's formal investment name and expanded investor name caused a duplicate instead of an update.

**How to apply:** Recognise case, spacing and punctuation differences, spelling variants, abbreviations and previously approved aliases when suggesting existing matches. Use reliable identifiers such as PAN, folio, ISIN and account identity to confirm ownership and investment identity. Name similarity alone must not silently merge different people, fund schemes, classes or positions. Present genuine ambiguity for clear review, retain accepted aliases and never default an unmatched import into creation.

Shared recognition must not become a generic financial upsert. Keep each asset's native statement, snapshot, transaction and valuation processes separate. Review unresolved names before the first write; preserve stronger identifier-bound review receipts rather than rewriting their contents. Retain original ownership descriptions, including percentages, when associating an owner.

**Why:** The user's requirement spans all importers, but explicitly preserves independent asset processes. A name-recognition fix must not alter quantities, costs, legal ownership shares, dated marks or protected transaction history.

Recognition acceptance and a completed financial save are different events. Keep that distinction explicit in audit history, and make approvals usable across autoscale instances without allowing concurrent reuse.

**Why:** Native financial checks can still reject an entry after a user accepts its recognition choices. Labelling that acceptance as a successful import would mislead the owner reviewing staff activity; instance-local approvals can also cause avoidable failures after publishing.

**How to apply:** Bind approval to the reviewed input, actor, workspace and current identity evidence, claim it once in shared storage, and retain the native save's own success/failure evidence. Never replay an uncertain financial write to recover a review.

A missing investor assignment can masquerade as an unrecognised company even when its ISIN matches. Diagnose ownership before weakening security matching or asking for another upload.

**Why:** A named broker note saved as unassigned searched only unassigned positions and missed a renamed company's correctly identified holding. Short and expanded investor names also existed as separate profiles, so name similarity could not safely select an owner.

**How to apply:** Keep named-client evidence from silently becoming unassigned. Recover already-saved notes through an explicit, tenant-scoped owner review bound to confirmation; retain broker names and all economics, audit the association, and never substitute a different already-assigned owner.

Remember investor-name associations only after explicit confirmation, using the stable reviewed owner ID. Suggestions, parsed names and unconfirmed previews must never teach the matcher. A remembered name conflicting with another profile remains ambiguous, including when an honorific is added or removed.

**Why:** Automatic learning can turn one parser or ownership error into repeated incorrect imports. The global alias directory is privileged reference data; ordinary import approval must not grant permission to rewrite it.

**How to apply:** Reuse server-owned confirmation evidence within the same workspace, preserving original names and financial history. Profile checks are read-only suggestions; missing or matching names alone do not authorise merging owners.

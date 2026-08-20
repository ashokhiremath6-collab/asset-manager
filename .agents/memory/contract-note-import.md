---
name: Contract note import
description: Durable integrity rules for universal contract-note imports and reversals
---

The browser may select row IDs and confirm review, but it must never submit authoritative parsed values, identifiers, review flags, or source metadata. Keep those in a short-lived server session bound to tenant, user, and destination.

**Why:** Client-supplied parser output lets callers forge confidence/identifiers and bypass conservative matching or deduplication.

**How to apply:** Resolve selected rows and parsed header metadata from the server session at import time. Preserve one ledger row per source fill, including raw evidence and broker IDs.

Holding mutation may match only exact ISIN, then exact exchange + symbol + series. Names are evidence, never an automatic mutation key. Entity selection is an exact boundary; blank means unassigned only.

**Why:** Same-name securities and family members can otherwise be silently merged into the wrong position.

**How to apply:** Ambiguity must fail closed. A reviewed identifier-less BUY may create a separate holding, but must not alter an existing same-name row.

Explicit review cannot override a deterministically ineligible asset class.

**Why:** Universal broker documents may mix cash equity with F&O, currency, commodity, debt, or mutual-fund rows; importing those as equity corrupts holdings.

**How to apply:** Drop known non-cash rows before creating a review session and re-check eligibility at import. Keep uncertain cash-equity data reviewable, but never make known derivatives review-overridable.

Direct Equity snapshot history is append-only. Imports create derived snapshots; reversals append inverse ledger rows plus corrective snapshots, and must never delete or rewrite historical snapshots.

**Why:** Audit evidence must survive reversals, while newer authoritative statements must not be overwritten by an old pre-image.

**How to apply:** Serialize every portfolio snapshot writer with the shared transaction lock. Persist post-import affected-state signatures and reject reversal when a later/current snapshot changed an affected security.

Inside tenant import transactions, error paths must throw with a status code rather than return an error object.

**Why:** Returning commits fingerprints and partial writes.

**How to apply:** Insert dedup records and holding/ledger changes in one tenant transaction; let thrown failures roll back all of it.

Model extraction must never treat a token-limited response as complete.

**Why:** Large contract-note chunks can produce valid-looking but incomplete trade arrays when the model reaches its output limit, silently hiding fills from review.

**How to apply:** Keep chunks bounded, inspect completion reasons, and recursively split/retry truncated or incomplete JSON. Show extracted, reviewable, and selected counts separately in the review UI.

Large imports must batch independent database writes and bound advisory-lock waits.

**Why:** Sequential snapshot cloning and one-ledger-insert-per-fill can make large notes look stuck, while an unbounded advisory lock can leave the client waiting indefinitely.

**How to apply:** Keep holding arithmetic sequential where fills depend on prior fills, but batch snapshot clones and ledger inserts inside the same transaction. Use a transaction-local lock timeout and preserve retry-safe deduplication.
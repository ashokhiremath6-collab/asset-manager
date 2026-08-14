---
name: Contract note import
description: Rules for the contract-note → trade ledger → equity_line_holdings import flow
---

- Inside `withTenantDbContext` import transactions, error paths must **throw** an Error with `statusCode` — returning an `{error}` object commits the fingerprint/partial writes. Route catch maps `err.statusCode` to the response.
- Fingerprint (tenant+noteNumber+tradeDate unique index on contract_note_imports) is inserted FIRST inside the tx so duplicates 409 and failures roll it back.
- Holding matching must be entity-aware: same stock held by multiple family members must reject as ambiguous unless an entityName is supplied; never mutate another member's position.
- Contract notes only apply to direct-equity buckets (PROMOTER/IIFL) — both the request schema and the UI button are gated; CASH/STF would misclassify as DIRECT_EQUITY.
- Trade dates need calendar round-trip validation, regex alone lets 2026-99-99 through (and compares lexically).
- Undo must be a true reversal from pre-images captured at import time (recomputing from ledger rows loses non-recomputed fields like purchase date/source/IRR on fully-exited holdings), must be blocked when later trades exist on a stock in the note, and must serialize with imports via a per-tenant+bucket advisory lock (row locks can't cover holdings that don't exist yet).
</content>
</invoke>
<invoke name="Edit">
<parameter name="file_path">.agents/memory/MEMORY.md
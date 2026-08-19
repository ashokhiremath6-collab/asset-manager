---
name: Equity snapshot purchase-date carry-forward
description: Rules for carrying manually-entered purchase dates across Direct Stocks snapshot re-imports
---

- Direct Stocks Excel re-imports (POST /api/snapshots/confirm) snapshot anew and used to erase hand-typed purchase dates; carry-forward now fills blanks from the IMMEDIATELY PRECEDING snapshot only.
- **Why one snapshot only:** scanning history resurrects a sold stock's old date onto a later repurchase, corrupting returns. Absence from the previous snapshot = sold; no carry.
- Matching must key on resolved tenant-scoped entityId (resolveEntityId must get tenantId), never entity display names. A row with a resolved owner may only inherit that same owner's date; identity-only fallback is allowed only when both the incoming row and every prior row for the stock are entity-less and agree on one date; any conflict → skip (ambiguous).
- Backfill endpoint (POST /api/snapshots/:id/backfill-purchase-dates) must source strictly OLDER snapshots than the target (pass target createdAt), else restoring an old snapshot pulls future dates backwards; also strict portfolio.tenantId === tenantId (write endpoint — no tenant-null legacy pass).
- UI: "Restore missing dates" in the snapshot dropdown menu on the Portfolio Snapshots page, shown when holdings lack dates.

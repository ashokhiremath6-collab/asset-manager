---
name: MF/CAS import date carry-forward
description: Why user-entered purchase dates on fund holdings vanish across re-imports, and the rule new import flows must follow.
---

Every statement import (CAS import DP-equity + equity-MF paths, and the MF bulk-confirm path) creates a NEW snapshot with fresh holding rows. Consolidated/holdings views always read the newest snapshot. So any date a user typed onto an old snapshot's holding row is superseded (appears to "disappear") on the next import.

**Rule:** any import flow that creates a new snapshot for an existing portfolio MUST carry forward user-entered `purchaseDate` from the previous latest snapshot's holdings. Match by ISIN first (from `rawRowJson.isin`), then by lowercased company/scheme name. Helpers `buildPriorPurchaseDateMap(portfolioId)` + `lookupPriorPurchaseDate(map, isin, name)` centralize this.

**Why:** user-typed dates live only on the current snapshot's row, not on any portfolio/company-level field, so a new snapshot loses them unless copied forward.

**How to apply:** gate the carry-forward on `portfolio.tenantId === tenantId` (skip legacy null-tenant portfolios) so dates are never copied across the tenant boundary. Only recovers from the immediately previous snapshot — dates already lost to a past re-import are gone.

**Folio numbers:** stored in `equity_holdings.accountId` (importers already map "Folio" there); user-editable via PATCH /api/holdings/:id. Carry-forward across re-imports is stricter than dates: folio copies only on an unambiguous ISIN match, or a unique name match when neither side has an ISIN — never name-fallback when ISINs mismatch (renamed scheme must not inherit another holding's folio), and folio-only rows must not erase saved purchase dates.

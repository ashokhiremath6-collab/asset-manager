---
name: Shared chevron holdings table
description: All asset-section list pages must use the shared ChevronHoldingsTable; currency and purchase-price semantics rules.
---

All asset-section pages (Direct Equity, LRS, MF, PMS, Alternatives, Fixed Income, Debt Funds, Real Estate, Private Investments/Equity, Insurance, Promoter/IIFL/BankCash/STF) render their default list through `client/src/components/ChevronHoldingsTable.tsx` (chevron sections + Sections/Detailed toggle preserving old UI).

**Rules:**
- Never hand-roll another grouped table — map rows to `ChevronRow` and reuse the component.
- Totals inside the component are aggregated **per currency** and joined with " + "; allocation % and gain % render only when all rows share one currency. Do not "simplify" back to raw sums.
- Fixed-income `purchasePrice` is ambiguous (some rows total invested, some per-unit); the FixedIncome mapping picks the interpretation whose magnitude is log-closest to currentValue. Keep that heuristic if touching it.

**Why:** an architect review caught cross-currency sums labeled INR and per-unit-vs-total gain math as real valuation errors in the default view.

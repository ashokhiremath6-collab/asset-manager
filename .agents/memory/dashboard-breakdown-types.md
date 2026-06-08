---
name: portfolioBreakdown asset typing
description: /api/dashboard portfolioBreakdown mixes authoritative server types with generic user types.
---

The `portfolioBreakdown` array from `/api/dashboard` contains two kinds of line items:
- **Server-synthesised entries** with authoritative `type` values: DEBT_FUND, FIXED_INCOME,
  INSURANCE, PRIVATE_INVESTMENT, PRIVATE_EQUITY (and aggregated names like "Debt Funds",
  "Fixed Income", "Insurance Policies").
- **User manual portfolios** whose `type` is a coarse equity-style category (DIRECT_EQUITY,
  MUTUAL_FUND, PMS, FOREIGN_STOCKS) regardless of what the portfolio actually holds. A
  portfolio literally named "LRS – Bank Cash" or "LRS – Bonds and Debentures" still comes
  through as DIRECT_EQUITY.

**Rule:** any asset-class logic (stress testing, risk, allocation) must combine `type` with
keyword detection on `name` — `type` alone will treat a cash/bond manual portfolio as equity.

**Why:** the stress test was dropping cash/bonds/insurance by the full equity drawdown because
it keyed only off the base drawdown for every line.

**How to apply:** classify by authoritative `type` first, then fall back to name keywords;
check commodity/gold (incl. SGB) before debt so gold bonds aren't bucketed as plain bonds.

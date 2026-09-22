---
name: Equity ETF classification
description: Why equity ETFs use a separate equity view without migrating their underlying fund records.
---

Equity ETFs such as Nifty BeES belong in their own Equity subsection, not Direct Stocks. Liquid BeES is a different instrument and must not be admitted to the equity ETF category just because it trades on an exchange.

**Why:** The user explicitly requested separate Direct Stocks, Equity Mutual Funds and Equity ETFs. Copying or migrating the existing ETF holding merely to change navigation could duplicate wealth or disconnect its source statement, corrections and transactions.

**How to apply:** Keep one authoritative source holding and make the MF and equity-ETF views disjoint, including portfolio-card totals and owner filters. This is a presentation split, not a new persisted portfolio type or a migration of non-equity funds. Name-based display classification is not evidence for a ticker, ISIN, NAV or global security identity; do not use it to modify pricing.

Fractional Liquid BeES balances remain visible as residual holdings after selling whole units; do not round them to a whole unit or remove them.

**Why:** The user confirmed fractional Liquid BeES units cannot be sold and asked that the remainder be shown as a residual holding.

**How to apply:** Preserve its actual fractional quantity, remaining cost/value and source history in Short Term Funds. Label the residual explicitly; do not manufacture a fractional sale or confuse Liquid BeES with an equity ETF.

Dated ETF reporting follows the existing fund register's NAV valuation convention, not exchange execution prices. Apply the same disclosed saved-entry basis only when no related ledger exists.

**Why:** Equity ETFs remain fund-backed source records, and their dated contribution must reconcile with the current ETF register and total bridge without changing pricing basis silently. NAV and exchange prices are not interchangeable.

**How to apply:** Label historical NAV use explicitly; require exact scheme identity and an eligible dated NAV. Preserve fractional units, recorded exits, switches, rejected links and correction history. Display classification alone never resolves a pricing identity.
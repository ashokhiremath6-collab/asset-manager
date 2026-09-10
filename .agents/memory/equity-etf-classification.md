---
name: Equity ETF classification
description: Why equity ETFs use a separate equity view without migrating their underlying fund records.
---

Equity ETFs such as Nifty BeES belong in their own Equity subsection, not Direct Stocks. Liquid BeES is a different instrument and must not be admitted to the equity ETF category just because it trades on an exchange.

**Why:** The user explicitly requested separate Direct Stocks, Equity Mutual Funds and Equity ETFs. Copying or migrating the existing ETF holding merely to change navigation could duplicate wealth or disconnect its source statement, corrections and transactions.

**How to apply:** Keep one authoritative source holding and make the MF and equity-ETF views disjoint, including portfolio-card totals and owner filters. This is a presentation split, not a new persisted portfolio type or a migration of non-equity funds. Name-based display classification is not evidence for a ticker, ISIN, NAV or global security identity; do not use it to modify pricing.
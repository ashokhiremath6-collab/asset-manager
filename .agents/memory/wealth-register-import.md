---
name: Wealth Register importer scope
description: Which sections the WR Excel importer brings in and why others are skipped.
---

The Wealth Register Report is a summary-with-detail export: it carries a ready-made per-holding IRR % but only provides holding-level rows for some asset classes (Equity Mutual Funds, direct stocks like "Stocks India N"). Big buckets (Equity PMS, Private Equity, Fixed Income, Real Estate) usually appear as one-line aggregate totals with no per-holding detail.

The importer is section-aware: it walks top-level sections and opens a portfolio-group per importable subcategory. Classification is by section/name:
- section == "lrs" → FOREIGN_STOCKS (existing overseas behavior)
- name contains "mutual fund" → MUTUAL_FUND
- name contains "stock" → DIRECT_EQUITY
- everything else → skipped (returns null)

**Why:** intentionally conservative — PE/PMS/Fixed Income/Real Estate have their own modules, so importing them as generic equity holdings would be wrong. Only MF + direct stocks (and LRS) are pulled.

**How to apply:** if a user's WR file names its direct-equity bucket without "stock" in the name, it won't import — extend classifyAssetType rather than loosening it globally. Group identity is `${section}::${subcategory}` (groupKey), not bare subcategory, to avoid selection collisions across sections.

**PMS exception (added later):** the generic equity importer above still skips PMS, but there is now a dedicated PMS importer `parseWealthRegisterPms` used by the PMS page. It walks the same sheet, enters the block only on the no-qty `"equity pms"` subcategory header, and exits on the next no-qty header (subcategory or top-level) so mandate rows never leak into adjacent buckets (IIFL Investments, Stocks India N, etc.). Each qty=1 mandate → one PMS portfolio + snapshot(totalValue=currentValue) + one holding, so `/api/portfolios/pms-list` derives latestValue correctly. Entities come from the `(Entity:account:currency)` triple in the name. Normalize reportDate to ISO before using it as a snapshot asOfDate.

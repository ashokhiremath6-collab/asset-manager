---
name: Stock subcategory identity
description: Rules for keeping portfolio-level stock subcategory allocations stable across imports and manual trades.
---

Stock subcategory assignments must be portfolio-scoped and keyed by exact security identity, never by a snapshot holding ID or company-name similarity. Prefer the curated security ID, then exact ISIN, then exact ticker. For DBS holdings, use the authoritative ISIN retained in statement evidence when the top-level holding column is empty.

**Why:** Statement reimports create new snapshot holding rows, and names vary between custodians. Snapshot-row or fuzzy-name assignments would disappear or attach to the wrong stock.

**How to apply:** Project assignments onto current holdings at read time. New purchases may assign a subcategory in the same transaction as the single holding mutation; assigning or changing a subcategory on an existing holding must never alter its quantity.
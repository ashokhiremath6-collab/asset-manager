---
name: Stock subcategory identity
description: Rules for keeping portfolio-level stock subcategory allocations stable across imports and manual trades.
---

Stock subcategory assignments must be portfolio-scoped and keyed by exact security identity, never by a snapshot holding ID or company-name similarity. Prefer the curated security ID, then exact ISIN, then exact ticker. For DBS holdings, use the authoritative ISIN retained in statement evidence when the top-level holding column is empty.

**Why:** Statement reimports create new snapshot holding rows, and names vary between custodians. Snapshot-row or fuzzy-name assignments would disappear or attach to the wrong stock.

The same security may be split across strategies by owner-specific quantities. Strategy slices must never mutate or duplicate the authoritative holding: purchase value, current value, gain and allocation are projected proportionately, and assigned quantities may not exceed the owner's current holding quantity. An owner-specific split overrides the legacy whole-security category only for that owner.

**Why:** One owner can hold shares of the same company for two strategies, while another owner may categorize that security differently. Treating category as a single security label loses this distinction or double-counts the portfolio.

Legacy assignments created before owner allocation are safe only when the security has one current owner. If multiple owners hold the same security, suppress the legacy category from strategy-filtered views and require an explicit owner allocation; converting one removes the security-wide legacy row.

**Why:** Ownerless compatibility rows otherwise leak Ashok's category into Varun's same-security holding and duplicate that stock across owner views.

**How to apply:** Project assignments onto current holdings at read time. New purchases may assign a subcategory in the same transaction as the single holding mutation; assigning or changing a subcategory on an existing holding must never alter its authoritative quantity. Validate replacements atomically against the correction-overlaid current quantity.
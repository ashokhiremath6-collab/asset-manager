---
name: Stock subcategory identity
description: Rules for keeping portfolio-level stock subcategory allocations stable across imports and manual trades.
---

Triveni Power Transmission belongs to Stocks India 2, not Algorithm.

**Why:** The user explicitly confirmed the demerger classification on 2026-10-13 and reiterated on 2026-12-03 that Triveni Power Transmission is part of Stocks 2, not Algorithm.

**How to apply:** Correct the reviewed security's owner-specific category allocation rather than changing trades, quantities or demerger cost. Do not treat a saved Algorithm assignment as the user's intended classification. Any default must use the reviewed receiving identity and the same owner's fully allocated original holding, never a company-name match or another owner's category.
Stock subcategory assignments must be portfolio-scoped and keyed by exact security identity, never by a snapshot holding ID or company-name similarity. Prefer the curated security ID, then exact ISIN, then exact ticker. For DBS holdings, use the authoritative ISIN retained in statement evidence when the top-level holding column is empty.

**Why:** Statement reimports create new snapshot holding rows, and names vary between custodians. Snapshot-row or fuzzy-name assignments would disappear or attach to the wrong stock.

The same security may be split across strategies by owner-specific quantities. Strategy slices must never mutate or duplicate the authoritative holding: purchase value, current value, gain and allocation are projected proportionately, and assigned quantities may not exceed the owner's current holding quantity. An owner-specific split overrides the legacy whole-security category only for that owner.

**Why:** One owner can hold shares of the same company for two strategies, while another owner may categorize that security differently. Treating category as a single security label loses this distinction or double-counts the portfolio.

Legacy assignments created before owner allocation are safe only when the security has one current owner. If multiple owners hold the same security, suppress the legacy category from strategy-filtered views and require an explicit owner allocation; converting one removes the security-wide legacy row.

**Why:** Ownerless compatibility rows otherwise leak Ashok's category into Varun's same-security holding and duplicate that stock across owner views.

**How to apply:** Project assignments onto current holdings at read time. New purchases may assign a subcategory in the same transaction as the single holding mutation; assigning or changing a subcategory on an existing holding must never alter its authoritative quantity. Validate replacements atomically against the correction-overlaid current quantity.

If one owner has multiple separate positions in the same security, the existing owner/security allocation is a combined budget, not a budget to repeat on every position. Only a whole-stock assignment to one strategy has unambiguous position attribution; partial splits across separate positions require position-specific history.

**Why:** Repeating one saved allocation on a separate purchase and a demerger position can display the same shares twice and hide the real remaining quantity.

**How to apply:** Show the combined allocation scope and the selected row's own quantity separately. Preserve each position's quantities, costs and ledger; reject ambiguous partial writes and require fresh scope review when the combined quantity changes.

Group XIRR is a current-holdings view, not a reconstructed lifetime strategy return. Combine actual dated cash flows for fully selected positions; do not average their returns or assume a present-day partial allocation applied throughout history.

**Why:** Current allocation quantities do not establish which historical purchases and sales belonged to a strategy. Scaling the full holding's history would silently invent that attribution.

**How to apply:** Combining categories may restore the full position and permit its existing history to be used once. Partial positions without allocation-specific history remain explicitly unavailable. Keep currencies separate and require the report's owner, quantity and ending value to match the displayed holding.

When an already-reconciled stock loses XIRR only in a strategy-filtered view, compare its owner-specific allocated quantity with its authoritative full quantity before requesting history again.

**Why:** A transposed allocation quantity made a complete, calculable holding appear to have missing history. The position and trades were intact; the strategy view selected only part of the shares.

**How to apply:** Reproduce the full-position and filtered results separately. Report the exact allocation gap and obtain approval before changing the category allocation; never alter trades or silently prorate historical cash flows to conceal it.
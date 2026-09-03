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

**PMS exception (added later):** there is now a dedicated PMS importer (`parseWealthRegisterPms`) for the PMS page that pulls the "Equity PMS" section, with entities from the `(Entity:account:currency)` triple.

**Entity linking must be tenant-scoped:** `resolveEntityId` auto-creates entities. If it creates them with only a userId (no tenantId), they are invisible to tenant-scoped reads like `getEntities(undefined, tenantId)` and show as "Not linked". Always pass the active tenantId so lookup AND creation are tenant-scoped.
**Why:** tenant-owned reads filter by tenant_id; an entity with null tenant_id silently disappears from the UI even though the portfolio references it.
**How to apply:** any importer that resolves/creates entities for tenant-owned records must thread tenantId through. Orphaned (null-tenant) entities can be self-healed by reattaching to the single tenant that references them via a portfolio — only when exactly one tenant references them, never nondeterministically.

**DBS Investment Statement exception:** Portfolio Details classifications such as cash, equity, fixed income, and fund subclasses all remain under LRS/FOREIGN_STOCKS. Preserve the displayed classification, convert native values once to INR using LRS FX, and retain native values/rates as audit metadata. Non-equity classifications must never receive live equity quote overlays.

**Why:** the owner wants the whole overseas investment statement consolidated under LRS while retaining its statement-level asset classification; routing rows into domestic modules or treating native values as INR changes both ownership semantics and valuation.

**How to apply:** enforce the Portfolio Details text boundary before AI extraction, keep confirmation tenant/session-bound and atomic, and use the durable statement classification to exclude non-equity rows from stock repricing.

Excel and PDF previews are server-authoritative, short-lived sessions bound to the active tenant and uploading user. Confirmation may select cached group keys only; it must never accept parsed holdings or report dates back from the browser.

**Why:** PDF extraction uses an external model and all browser preview data is editable by callers. Persisting either payload directly would bypass normalization, section restrictions, and tenant ownership.

**How to apply:** authorize before parsing or external processing, cache only normalized results, and make confirmation derive every saved field from that cache.

DBS PDFs repeat section names in the contents page. The live investment area must be anchored on the final `Your Total Asset` occurrence, not the first `Portfolio Details` or `Transactional Details` text.

**Why:** contents-page headings look valid but contain no holdings or activity; accepting them can silently produce an empty ledger.

**How to apply:** split holdings and investment transactions only after the live asset anchor. When complete cash opening/closing balances are printed, every extracted CASH/FX leg must reproduce them or staging must fail.

DBS rows preserve physical evidence while treating linked legs as one economic event: quantity history is edited through SECURITY legs, paired settlement CASH/FX legs remain immutable, and XIRR uses the linked cash amount and settlement date.

**Why:** editing/counting both legs doubles quantity or cash; discarding the cash leg loses the authoritative settlement and audit trail.

**How to apply:** reconcile cash across all selected classifications, persist each row once under its derived classification, carry linked-event identity through corrections, and deduplicate only within the source statement.

DBS preview totals must use the statement's printed SGD-equivalent subtotals; never add mixed native USD/SGD/EUR/AUD/CAD amounts and label the result SGD. The section subtotals must sum to printed Total Asset before staging.

**Why:** native values are intentionally retained for correct per-holding INR conversion, but their raw sum has no financial meaning and can materially understate the portfolio.

**How to apply:** show printed reference-currency totals in preview, retain native values separately for persistence/audit, and block staging when classified subtotals do not cover the printed grand total.

An accepted DBS statement with unavailable predecessor evidence is historical evidence only: retain its snapshots and rows for the next statement's reconciliation, but never include it in current holdings, totals, or portfolio counts. Only a successfully reconciled DBS statement becomes current.

**Why:** an opening statement imported after a newer manually recorded position doubled the visible portfolio even though the acknowledgement explicitly described a history-only save.

**How to apply:** mark unavailable accepted snapshots as history-only, mark reconciled DBS snapshots explicitly current, and fail closed for legacy DBS snapshots without evidence classification. Reconciliation reads history; current-portfolio projections do not.

Confirmed DBS imports retain the original statement in a tenant-isolated document vault. The PDF, owner, printed total, classifications, evidence status, and linked snapshots must be committed atomically; deleting the vault copy must not delete historical portfolio evidence.

**Why:** the owner wants original statements available for later review, while statement evidence must remain append-only and usable for reconciliation even if the stored PDF is removed.

**How to apply:** keep document bytes behind authenticated no-store routes and forced RLS. One statement has one reviewed entity across every selected classification; different family members have independent vault and predecessor chains.

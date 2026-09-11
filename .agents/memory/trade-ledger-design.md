---
name: Trade ledger design
description: Decisions for the trade_transactions buy/sell ledger and realised gains
---
- Realised gain is captured at sell time from avg cost BEFORE the holding is reduced/deleted; sell price falls back to market price if not given.
- Trade dates are stored in **IST** — Indian FY (Apr–Mar) grouping breaks with UTC around Apr 1.
- Share-history rows are explicitly `HISTORY_ONLY`: create, correction, and reversal append audit rows but never mutate current holdings or snapshot totals. Future completed trades entered on that screen use the same record-only rule.
- **Why:** ledger must survive full exits; snapshots lose sold holdings entirely.
- New tenant-owned tables need both an RLS policy block in the rls script AND their routes wrapped in the tenant DB context, or writes fail / reads go empty once RLS is enforced.
- The whole manual trade (snapshot selection/creation, holding mutation, snapshot total, ledger insert) runs in one tenant-context transaction so any failure rolls back the entire trade.
- For multi-owner registers, manual trades target the newest statement containing the requested holding/owner, not the portfolio's globally newest snapshot. **Why:** owners can have independently dated snapshots; a global pick hides other owners from the sell picker and writes changes outside their displayed register.
- Short Term Funds trades update their equity-line holding and append the permanent ledger row in one tenant transaction. All request forms for one owner+fund share a canonical advisory lock; holding identity, name, and owner are server-authoritative.
- Manual buy/sell must recompute the holding's `irr` (open-position XIRR via `computeOpenPositionIrr` in server/xirr.ts) — the imported statement IRR is stale once quantities change; null clears it so the client CAGR fallback applies. Same-day positions return null (annualized intraday is noise). Purchase dates are ISO or "dd-MMM-yyyy" — normalize explicitly, never `new Date(raw)` (Safari rejects dd-MMM-yyyy).
- Corrections remain append-only. `HISTORY_ONLY` corrections bypass balance effects; `APPLIED` corrections reverse and replace their holding effect. All ledger storage calls must use the tenant DB context or RLS makes them read/write nothing.
- Backed holdings may receive audited ISIN and folio/account metadata corrections without rewriting their ledger. Demat/account references for Direct Stocks are optional.
- Show financial details alongside editable identity in the same holding dialog, but mark transaction-linked values read-only rather than hiding them.
- Transaction corrections should open within holding details, not require a separate portfolio or whole-history reconstruction. **Why:** the user found that navigation too lengthy and mutual-fund links misleadingly opened stock history. Preserve the original audited correction safeguards.
- **Why:** The user explicitly chose one combined view with protected transaction-calculated values, not permission to overwrite the ledger.
- **Why:** the user must be able to correct identity without inventing an account reference or altering historical quantities, dates, or costs.
- **How to apply:** allow only identity fields through the transaction-derived holding edit guard; leave financial changes in investment history. Short-term folios remain audited overlays because their source table has no folio column.
- An older applied Direct Equity row cannot be inverted against the present holding in isolation. Rebase only that owner+security+snapshot scope: unwind current heads newest-first, revise evidence append-only, then replay chronologically and recalculate downstream sale basis.
- **Why:** later sells may have consumed units and basis from an older buy; a one-row inverse can fail on negative units or silently corrupt cost basis.
- **How to apply:** keep the rebase under the tenant transaction and portfolio lock; reject an overselling revised sequence atomically rather than changing balances or evidence partially.

History confirmation must reconcile against the effective, tenant-corrected position, not the immutable statement's original quantity. Serialize the check with holding corrections.

**Why:** A corrected quantity can be displayed as reconciled while a raw-row confirmation rejects the identical history.

**How to apply:** Use the same correction-overlay policy for the displayed position and transactional validation, preserving both original evidence and current corrections.

Manual stock-history prices and cash amounts are entered and retained in the investment's native currency. An imported holding's INR reporting wrapper is not proof that its investment currency is INR.

**Why:** DBS statements can retain native currency and amounts alongside INR-converted holding fields. Treating entered USD prices as INR corrupts reporting; converting already-INR holdings again also misvalues them.

**How to apply:** Resolve investment currency from retained native evidence, derive INR transaction reporting using an actual on-or-before transaction-date rate, and show unavailable coverage rather than invented rates. Existing differently labelled ledger rows require explicit review before reinterpreting their amounts; preserve old audit evidence.

---
name: LRS manual register
description: Manual valuation authority, evidence-preserving removals, and independent LRS position identity.
---

**Rule:** Savings and Investment Account are cash-balance-only LRS groups, not containers for the existing securities.
**Why:** The user clarified that these groups hold balances in different currencies; all other investment categories must remain unchanged.
**How to apply:** Keep currency-specific balances in LRS value, treat their XIRR as not applicable, and never automatically move securities into these groups or duplicate balances in Bank Cash.

Exclude ELNs from the combined LRS XIRR without removing them from holdings or wealth totals.

**Why:** The user explicitly requested an overall blended cash-flow XIRR for the other investments, with ELNs ignored for that calculation.

**How to apply:** Combine dated cash flows rather than averaging position percentages. Identify any other position excluded for unavailable history; never invent flows or rewrite confirmed transactions to obtain a return.

LRS removal is a current-view exclusion, not a sale or destruction of statement/trade evidence. Excluded rows must still carry their effective corrected owner, account, and instrument through snapshot selection and DBS supersession before being hidden.

**Why:** hiding the row too early resurrects an older Wealth Register holding; ignoring its ownership correction can resurrect another owner's older snapshot. Corrections may update the exclusion's identity but must never restore its quantity or current value.

**How to apply:** exercise corrections plus multiple owners, multiple snapshots, and overlapping DBS/Wealth Register evidence whenever changing current-value selection.

Manual positions are independent even when name and owner match. A backdated edit is an explicit replacement, not an older market observation. Dated manual values remain authoritative over live quotes.

**Why:** name-based dedup and date-based revision selection can silently omit separate positions or their latest correction.

**How to apply:** preserve this rule consistently across LRS, Dashboard, and every Family Summary dedup stage, including the final family slice markers.

When a manual position and a statement position are explicitly reviewed as the same investment, retire only the approved duplicate from current values and keep the statement-backed observation.

**Why:** The user approved this evidence-preserving workflow and confirmed it worked in the published app on 2026-10-21. This is not permission to automatically deduplicate all matching manual positions or invent a redemption.

**How to apply:** Require item-specific approval; preserve source history and do not generalize one successful removal into approval for other holdings.

Manual BANK CASH in LRS does not mirror a Bank Cash account. It represents an independently entered foreign balance.

**Why:** automatic mirroring without account identity could double-count a balance already recorded in Bank Cash.

**How to apply:** retain the UI warning not to enter the same balance in both modules; do not infer account linkage from a display name.

LRS purchase and sale history feeds calculated XIRR and controls displayed remaining units when purchases cover the imported position; dividends contribute the net receipt after withholding tax. Bank balances remain unchanged.

**Why:** on 2026-09-09 the user reported that Apple still showed 300 units after a recorded sale of 150. A complete effective history must display purchases minus sales, including the latest append-only corrections.

**How to apply:** project units only from complete effective history; partial history must not manufacture a balance. Preserve imported holdings and evidence, apply revisions/deletions exactly once, refresh live valuation from projected units, and never alter bank balances.

**Rule:** LRS native/INR gains and XIRR must use one native acquisition basis. Prefer retained native fields; when complete purchase history exists, derive fee-inclusive weighted native cost and remaining basis from that effective history.
**Why:** INR-wrapped imports were displayed as native gains, producing impossible gains while INR gains and XIRR were blank.
**How to apply:** convert the native basis once with the verified FX rate, subtract like currencies, and use native terminal value/currency for XIRR. Never label stored INR basis as native.

**Rule:** live-priced LRS XIRR uses the live valuation day as its terminal date; statement-only XIRR must normalize the statement date to ISO first.
**Why:** display-formatted snapshot dates caused otherwise complete stock histories to show no XIRR after live repricing.
**How to apply:** keep the strict XIRR date contract; choose the valuation source's date before calculation rather than passing presentation dates through.

**Rule:** when transaction history changes displayed units, scale a retained terminal value from the quantity that value actually represents—not from a later correction overlay.
**Why:** an old quantity overlay caused an already post-sale Apple valuation to be halved a second time, materially understating XIRR.
**How to apply:** infer valuation quantity from retained native value ÷ valid native unit price. Without per-unit evidence (for example face-value ELNs), keep the effective quantity and do not auto-scale.

**Rule:** ELNs may have individual and subtotal XIRRs from actual dated purchases, coupons, proceeds and terminal valuations; they are no longer inherently not applicable.
**Why:** The user explicitly requested coupon-inclusive ELN returns. Face/notional values can still look like quantities, so the calculation must reconcile documented units rather than invent a one-unit holding.
**How to apply:** Keep quantity and valuation evidence consistent, never infer guaranteed coupons from a reference rate, and leave the deferred headline policy alone.

**Rule:** Enabling ELN XIRR does not authorize scaling a statement valuation by quantities from cash-flow history. Face/notional amounts are not share counts.
**Why:** Removing the single-instrument handling exposed a mixed-unit history as 100,001 units and inflated the displayed LRS value by orders of magnitude. Simple same-unit coupon fixtures did not cover that imported-data case.
**How to apply:** Keep the dated statement value authoritative unless comparable unit evidence explicitly supports a change; calculate XIRR from dated cash amounts. Incompatible history must leave XIRR unavailable, not rescale the valuation or silently repair saved records. Include mixed notional/instrument history in valuation regression coverage.

**Rule:** explicit stock/ETF instrument descriptions override stale LRS category metadata; legacy ELN subtypes collapse to ELN.
**Why:** source portfolios can contain mixed instruments, so grouping by source portfolio strands correctly classified rows under the wrong heading.
**How to apply:** normalize display type from the instrument descriptor, then use that display type as both the filter value and visual group identity.

**Rule:** single-purchase LRS return inputs must be like-currency: native live price uses retained native acquisition value.
**Why:** custodian imports may store headline purchase value in INR while retaining native basis separately; mixing them makes valid dated XIRR unavailable or nonsensical.
**How to apply:** pair native quantity×price/current value with native purchase value; use INR values only in an all-INR cash-flow calculation.

**Rule:** an unlinked zero-unit DBS cash row may supply cash evidence to a same-holding/date/action/currency security trade, but never units.
**Why:** otherwise valid split-and-sale histories fail quantity reconciliation even though the zero-unit row is only the cash side of the same event.
**How to apply:** require an exact applied-holding match and a positive-unit companion; use signed native cash once and exclude the zero-unit row from quantity math.

**Rule:** parallel corrected ledger branches for one LRS event must prefer the holding's native currency; identical corrected distribution branches count once.
**Why:** legacy revisions can leave both mislabeled-INR and corrected-native purchases active, doubling units, plus duplicate dividend correction branches.
**How to apply:** only dedupe exact-holding/date/action/unit events when a native-currency counterpart exists; collapse distributions only when corrected fields match exactly.

**Rule:** treat the LRS data-entry register as the table of contents for economic events; the current user-edited version is authoritative and older versions are audit-only.
**Why:** the user explicitly requires their edited version to win; replaying superseded imports, corrections, and settlement cash creates conflicting quantities and suppresses valid XIRR.
**How to apply:** resolve current correction lineage once for every list and performance read, prefer native-currency unit evidence, and attach settlement evidence without changing the edited event's units. Return structured diagnostics when XIRR is withheld.

**Rule:** LRS list XIRR must support a dated native statement terminal without requiring a live quote; the performance route must use the statically bundled shared solver.
**Why:** participation certificates do not trigger the ordinary-share performance fetch, and a deployed dynamic solver path returned null for otherwise valid CrowdStrike flows.
**How to apply:** calculate ledger XIRR in the list from native current value ÷ units at the statement date when no quote exists; keep the same solver import across list and performance paths.

**Rule:** LRS sale projections must scale terminal value, remaining basis, and gain with effective units; a fully sold position disappears from the current register while retaining its history.
**Why:** projecting only quantity left sold Exim bonds at zero units while retaining the entire imported statement value.
**How to apply:** scale statement monetary fields by effective units ÷ statement units before valuation and aggregation; omit reconciled zero-unit holdings from the current register, but retain their append-only history.

**Rule:** do not infer whether an LRS fix is deployed from `/api/version`; verify the live endpoint behavior. Keep an independent bracketed XIRR fallback for valid conventional cash flows.
**Why:** repeated publishes retained the same environment-derived version identifier, while CrowdStrike's valid reconciled flows still failed only in the primary production solver.
**How to apply:** diagnose from source/current flow counts and the live reason code; when the primary solver returns null, run the dated-amount bisection fallback before withholding XIRR.

**Rule:** a corrected security transaction's trade date controls XIRR; never let settlement metadata inherited from the replaced import override it. A separate cash companion may use its own value date.
**Why:** CrowdStrike's corrected 2023 subscription retained the replaced DBS sale's 2026 value date, putting the investment after a sale and making every XIRR solver reject the timeline.
**How to apply:** for the security row itself use tradeDate first; use valueDate first only when cash evidence comes from a distinct linked or matched cash row.

One save intent must produce one cash-flow record, even when clicked repeatedly or retried after a lost response. Do not deduplicate by date, price or amount: separate genuine transactions can be identical.

**Why:** the user reported one entry appearing three times. Request replay protection must distinguish transport retries from separate intended trades.

Deletion markers must retain legacy evidence without being validated as new, active trades.

**Why:** an imported zero-unit row was visible but could not be removed because active-trade quantity validation also rejected its deletion marker. Never invent a positive quantity just to satisfy that validation.

An explicit security-trade reversal retires its exact-linked settlement evidence only when no current security leg survives for that event. Apply this during current-version selection, before reversal evidence is discarded. An audited LRS record revision that redefines that settlement row as a valid transaction takes precedence over this automatic retirement; it must not override a direct correction or reversal of the settlement itself.

**Why:** a reversed trade can leave a zero-unit cash companion that blocks XIRR or duplicates proceeds. A separately entered sale may have a deliberately corrected date; matching by amount or proximity would override that decision.

**How to apply:** require the same tenant, owner, holding, portfolio, source, currency, and linked event. Keep source records untouched, preserve settlement evidence for surviving security legs, and leave unmatched cash unresolved rather than silently dropping it.

Legacy LRS trades with no explicit owner may inherit it only from their exact, tenant-scoped holding and matching parent portfolio. Never replace a conflicting explicit owner, or relax stock/MF ownership boundaries to accommodate LRS.

**Why:** older history-only LRS trades omitted the owner while retaining exact parent IDs. Treating those as unrelated broke valid statement returns; name-based inference or overwriting explicit owners would mix investments.

**How to apply:** resolve complete correction chains before narrowing to a holding. Apply parent inheritance only inside LRS adapters, and preserve the approved native-only category boundary separately from mixed-currency headline aggregation.
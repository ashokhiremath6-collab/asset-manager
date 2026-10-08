---
name: Universal XIRR adapters
description: Cross-asset rules for calculated-versus-reported performance without duplicating source ledgers
---

**Rule:** Each asset class keeps its authoritative ledger. A read-time adapter normalizes dated investor cash flows, tax treatment, terminal valuation/date, reported XIRR, currency, and coverage into one comparison model. Never copy those records into a parallel universal transaction table.

**Why:** source ledgers have different correction, evidence, and accounting rules. Duplicating them creates drift, while value-weighting per-holding returns produces a number that is not a true portfolio XIRR.

**How to apply:** Calculate one XIRR from the combined dated flows for the requested asset boundary. Investments are negative; withdrawals, distributions, income, and repayments are positive. Add a calculation-only terminal valuation. Compare a reported return only when it belongs to that same terminal statement/date.

If complete dated history or a trustworthy terminal valuation is missing, show “Calculated XIRR unavailable—complete history required.” Do not infer missing flows from purchase value. Any malformed active authoritative flow invalidates the calculation; never skip it and claim complete coverage. Keep currencies isolated, and retain flows after the terminal date in the ledger while excluding them until a newer valuation exists.

**Eligible-position coverage:** The user approved preventing an unlinked position from hiding returns for eligible positions. For fund aggregates, exclude the entire unsupported position rather than individual inconvenient transactions; disclose partial coverage, included counts and each excluded position's reason. Preserve all financial records and value totals.

**Why:** An unrelated missing holding reference repeatedly blocked otherwise usable portfolio returns after the approved reconciliation repairs. This approval changes return presentation, not financial reconciliation or snapshot-based summary accounting.

**How to apply:** Include verified closed history alongside eligible current positions and solve combined cash flows, never average rates. Exclude every claimant of an ambiguously allocated transaction; never pick an arbitrary winner. An aggregate with no eligible positions stays unavailable, and mixed currencies still require explicit conversion. Do not present a partial result as the return of the whole portfolio. Extend this policy to other asset adapters in separately scoped steps, without reopening final reconciled production records.

**Debt Funds exception:** The user explicitly authorized a one-time-purchase assumption when no cash-flow history exists. Use the corrected saved purchase date and invested amount with the dated valuation, never today's date. Explain the assumption in the UI.

**Why:** These Debt Fund positions are typically single purchases; blanket missing-ledger suppression hid usable returns even after their dates were supplied.

**How to apply:** Existing manual history replaces the assumed purchase, malformed history never falls back, and known trades/redemptions require reconciliation. Apply the same result to list and detail views. Combine dated flows for category returns rather than averaging holding percentages.

For aggregate LRS XIRR, convert each native-currency realised flow to INR using FX on that flow's authoritative date, and convert each open position's terminal value using FX on its valuation date. Exited positions contribute history without a terminal. Calculate one combined XIRR; never average holding returns. Bond/ELN subtotal eligibility does not authorize changing the deferred headline policy.

**LRS reporting currency:** Individual, detail/history, and combined calculated returns must all be reported in INR. Preserve native-currency amounts for transaction entry; keep statement returns separately labelled rather than mixing their unverified currency basis into calculated comparisons.

**Why:** The user requested consistent INR reporting after native-USD holding returns appeared lower than an INR subtotal, making a valid calculation look incorrect.

**How to apply:** Reuse the subtotal's dated cash-flow and FX policy for each holding; missing FX means unavailable, never a fallback to native XIRR. Share loaded evidence and request-local FX across individual and combined calculations.

**Coupon policy:** Bond and ELN returns include dated net coupon receipts and the remaining market value; an entered coupon rate does not generate assumed payments.

**Why:** ELN coupons may be conditional, and market gains are already captured in the terminal valuation. Adding a coupon rate or market gain separately would invent or double-count returns.

**How to apply:** Require actual payment evidence, preserve gross/tax/net when entered, and exclude payments after the terminal valuation until a newer valuation exists. Imported net receipts do not establish an otherwise unknown tax split.

**LRS table subtotal boundary:** Asset-class subtotals describe the currently visible, corrected holdings, with their effective dated history and current authoritative valuations. They are separate from the lifetime headline, which also considers exited positions. Resolve category membership from the current table source, not every historical statement row.

**Why:** Historical snapshots are evidence, not additional current investments. Including them can duplicate positions or make a complete current asset class unavailable because an obsolete row has no ledger.

**How to apply:** Keep subtotal calculations independent of headline completion and apply the same owner, advisor, and investment-type filters as the table. Combine dated INR cash flows, retain explicit predecessor history, and fail closed for missing evidence within the selected current holdings. A displayed per-holding return is not enough to infer aggregate cash flows.

**Valuation currency:** A foreign-currency holding with an explicit dated INR valuation does not need a separately entered native valuation just to calculate an INR subtotal.

**Why:** Imported funds can retain valid INR statement values while their native-value columns are blank. Rejecting that observation blocks a supported calculation; treating the INR number as native would instead overstate its value.

**How to apply:** Preserve the dated INR terminal amount exactly. If validation requires native units, normalize with verified dated FX and use the identical rate when converting back for aggregation. Never save this normalization as a native NAV or substitute today's FX.

**Cash subtotal policy:** Cash balances are held for liquidity; their standalone subtotal XIRR is not applicable, not a missing-history problem. Do not require cash histories solely to populate that subtotal.

**Why:** The user approved treating cash balances differently from return-seeking investments. Deposits and money-market funds remain investments, not exempt cash merely because they are liquid.

**How to apply:** Preserve cash in portfolio value and currency exposure. The user explicitly confirmed that non-interest-bearing cash still affects portfolio XIRR: include ending cash in terminal portfolio value, and treat transfers between cash and investments as internal, not external contributions/withdrawals. Do not extend the subtotal exemption to the headline return or change the deferred headline calculation merely to adjust cash labels.

**Currency and revision validation:** A populated individual LRS return does not establish that its transaction currency labels are correct. Resolve explicit record-history revisions using the same authoritative history as individual performance, and request confirmation before treating INR-labelled amounts as USD.

**Why:** Real records included an edited cash sale whose security row was reversed, and native-looking trade prices labelled INR. A different ledger projection lost the retained sale; silently changing currency would conceal a separate data error.

**How to apply:** Replay the actual affected history when diagnosing subtotal failures, keep revision and native-currency boundaries consistent, show the exact blocker visibly, and batch request-local tenant evidence rather than re-reading whole history for each holding.

**Manual-ledger exception:** Asset classes with no authoritative transaction source may share one manual-only ledger and manual terminal valuations. Corrections and reversals stay append-only; zero is valid only as a terminal valuation.

**Why:** Mixing imported or statement evidence into a user-staged ledger obscures provenance, while mutable edits break auditability and can silently rewrite historical XIRR.

**How to apply:** Keep manual history, terminal values, and correction parents on the same manual provenance boundary. Never extend this exception to classes that already have an authoritative trade or cash-flow ledger.
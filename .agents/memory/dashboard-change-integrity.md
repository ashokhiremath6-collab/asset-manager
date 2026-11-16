---
name: Dashboard change integrity
description: User requirements for explainable wealth changes and evidence boundaries.
---

The daily Dashboard bridge must include every asset class in the selected family scope, including unchanged classes, and reconcile their changes to the headline difference. “Yesterday” means the previous IST calendar day, not the previous refresh.

**Why:** The user explicitly requested yesterday-to-today changes for all asset classes, not just the total or the classes that moved.

**How to apply:** Use exact same-scope saved readings. Disclose missing yesterday evidence rather than substituting another day, fabricating an opening balance, or calling recorded-value changes investment gains.

The user considers unexplained Dashboard headline changes unacceptable. Correctness includes explaining changes, not merely making other screens match the latest number.

**Why:** Statement classification duplicates and inconsistent valuation sources produced apparent wealth movements without recorded investment activity. The user explicitly requested corrective work after rejecting unexplained totals.

**How to apply:** Compare exact saved readings under the identical entity scope. Attribute market/NAV/FX movement only when dated evidence and the numerical calculation support it; a row entering or leaving the current view does not prove a purchase or sale. Clearly distinguish unexplained differences from verified movements. Do not force a recalled target total, rewrite approved financial history, or describe an unsaved earlier Dashboard total as independently reconstructed.

A persisted quote labelled `market-close` is not, by itself, proof of a final closing price or a stable daily valuation.

**Why:** Saved production readings showed prices and FX changing during the same trading date without any quantity, source-record, or workspace revision changes. Their valuation label still said market close.

**How to apply:** Check actual quote observation times and market-session finality before describing a value as a closing mark. Distinguish live-price movement from addition errors; obtain approval before changing the portfolio's live-versus-end-of-day valuation basis.

The user selected stable end-of-day Dashboard values on 2026-10-22: completed equity closes and completed daily FX candles, not intraday samples; newly published NAVs and saved holding changes still update the total.

**Why:** The user wants a reliable daily valuation rather than a headline moving with sampled live prices. A one-time change from the old intraday basis is a policy transition, not a new investment gain or withdrawal.

**How to apply:** Preserve the completed-close basis in the shared feed so current-value consumers do not diverge. Never certify an older intraday cache merely because its date is past. Keep actual dates and reject temporary statement/unknown fallbacks as completed-close migration evidence.

Dashboard availability must not require accepting a rejected valuation. A fallback may show only a verified receipt for the identical tenant and entity scope, explicitly dated and labelled as earlier, not current.

**Why:** Repeated consistency rejections prevented the Dashboard from displaying even an earlier verified aggregate. Removing the guard or showing rejected figures would recreate the unexplained-total problem.

**How to apply:** Preserve rejection and audit semantics. Do not blend earlier totals with current holdings or present a fallback as a live valuation. Contain Dashboard render failures without removing navigation, and distinguish availability protection from an independently confirmed root-cause repair.

An interrupted Dashboard read may be retried once automatically; a persistent conflict must retain the exact-scope verified fallback. This permission does not extend to replaying financial writes or retrying rejected older valuation evidence.

**Why:** Concurrent data or market-feed updates previously left users at a manual retry screen despite an existing verified reading.

**How to apply:** Bound recovery to one fresh read, keep consistency checks intact, and never present the rejected calculation as verified.

Valuation rejection diagnostics must retain the exact affected evidence dates and asset class; generic “older evidence” alone is insufficient to identify the failing source.

**Why:** A working fallback still left the live Dashboard unusable, and newer shared quote/NAV caches could not establish which request-time position had regressed. Do not infer a culprit from unrelated provider timeouts.

**How to apply:** Show holding-specific differences only to the authorized scoped requester. Production logs may contain asset classes and date transitions, but not private holding names, owners, identifiers or amounts. Diagnostic improvements alone are not a root-cause fix.

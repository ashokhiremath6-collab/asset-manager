---
name: Dashboard change integrity
description: User requirements for explainable wealth changes and evidence boundaries.
---

The user considers unexplained Dashboard headline changes unacceptable. Correctness includes explaining changes, not merely making other screens match the latest number.

**Why:** Statement classification duplicates and inconsistent valuation sources produced apparent wealth movements without recorded investment activity. The user explicitly requested corrective work after rejecting unexplained totals.

**How to apply:** Compare exact saved readings under the identical entity scope. Attribute market/NAV/FX movement only when dated evidence and the numerical calculation support it; a row entering or leaving the current view does not prove a purchase or sale. Clearly distinguish unexplained differences from verified movements. Do not force a recalled target total, rewrite approved financial history, or describe an unsaved earlier Dashboard total as independently reconstructed.

A persisted quote labelled `market-close` is not, by itself, proof of a final closing price or a stable daily valuation.

**Why:** Saved production readings showed prices and FX changing during the same trading date without any quantity, source-record, or workspace revision changes. Their valuation label still said market close.

**How to apply:** Check actual quote observation times and market-session finality before describing a value as a closing mark. Distinguish live-price movement from addition errors; obtain approval before changing the portfolio's live-versus-end-of-day valuation basis.

The user selected stable end-of-day Dashboard values on 2026-10-22: completed equity closes and completed daily FX candles, not intraday samples; newly published NAVs and saved holding changes still update the total.

**Why:** The user wants a reliable daily valuation rather than a headline moving with sampled live prices. A one-time change from the old intraday basis is a policy transition, not a new investment gain or withdrawal.

**How to apply:** Preserve the completed-close basis in the shared feed so current-value consumers do not diverge. Never certify an older intraday cache merely because its date is past. Keep actual dates and reject temporary statement/unknown fallbacks as completed-close migration evidence.

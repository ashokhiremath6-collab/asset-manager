---
name: LRS historical statement FX
description: A late-imported DBS statement must use its reporting date's FX, not the day the file was uploaded.
---

**Rule:** Rebuild historical INR marks from preserved native statement values and a verified exchange rate on or shortly before that statement's reporting date. Do not trust an old stored INR conversion as historical FX evidence, and do not silently substitute today's rate when the historical rate is unavailable.

**Why:** Earlier DBS imports converted native holdings using the rate available on upload day. A 2023 statement imported in 2026 could therefore have an accurately retained native mark but an anachronistic stored INR mark. A value bridge using that old conversion would misstate the historical movement.

**How to apply:** For any LRS statement lookback, use the immutable native holding and date-specific rate, show both dates, and make the comparison unavailable where either side lacks native values or verifiable dated FX. Keep recorded DBS activity separate from verified external cash flows: overlapping security, cash and FX legs cannot be summed as contributions or investment gain.

**Rule:** Determine the denomination of a valuation from its source, not merely the investment's currency label. The Wealth Register's LRS statement marks are already INR; imported DBS statements retain both an INR display mark and the original native mark. Multiply only a genuinely native USD value by its dated USD/INR rate.

**Why:** Treating an already-INR stored mark as USD produces a large double conversion. Conversely, using a DBS mark converted on upload day as a historical INR mark uses the wrong day's FX.

**How to apply:** At every new bridge or report projection, identify the source amount first. Keep source-INR marks in INR, recover DBS's original native amount before dated conversion, and never convert a currency-labelled total unless its underlying amounts share the same currency and date.

**Rule:** A selected LRS period return requires supported start/end valuation observations and reconciled effective history. Do not silently extend the dashboard's carried-position convention to investment returns.

**Why:** Carrying an old bond or fund value to a new date invents a terminal price; repeating statement rows can also detach or duplicate already-confirmed history.

**How to apply:** Preserve exact statement continuity, validate quantities at both boundaries, convert each cash flow at its own dated FX, and disclose missing boundary evidence. Only verified inception or full exit can establish a zero boundary. A combined investment-only return that excludes liquidity cash must be labelled as such, never as whole-account performance; a true account return additionally needs external-flow reconciliation.

**Rule:** The LRS statement Movement bridge accepts arbitrary calendar dates and matches each to the nearest imported statement in the selected owner scope; an equal-distance tie uses the earlier statement.

**Why:** The user requested unrestricted date selection rather than a dropdown limited to imported dates, with nearest monthly statement evidence.

**How to apply:** Show requested dates, actual statement dates and day gaps, explicitly disclose that a selected statement may precede or follow the requested date, and use actual statement dates for marks, FX and activity. Reject a comparison when both boundaries map to the same statement. The user subsequently approved period XIRR using actual observed windows as well; apply [nearest statement windows](nearest-statement-windows.md), never silently relabel an observation as a valuation on the selected date.
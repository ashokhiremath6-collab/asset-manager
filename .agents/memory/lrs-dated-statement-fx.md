---
name: LRS historical statement FX
description: A late-imported DBS statement must use its reporting date's FX, not the day the file was uploaded.
---

**Rule:** Rebuild historical INR marks from preserved native statement values and a verified exchange rate on or shortly before that statement's reporting date. Do not trust an old stored INR conversion as historical FX evidence, and do not silently substitute today's rate when the historical rate is unavailable.

**Why:** Earlier DBS imports converted native holdings using the rate available on upload day. A 2023 statement imported in 2026 could therefore have an accurately retained native mark but an anachronistic stored INR mark. A value bridge using that old conversion would misstate the historical movement.

**How to apply:** For any LRS statement lookback, use the immutable native holding and date-specific rate, show both dates, and make the comparison unavailable where either side lacks native values or verifiable dated FX. Keep recorded DBS activity separate from verified external cash flows: overlapping security, cash and FX legs cannot be summed as contributions or investment gain.
---
name: Dated valuation evidence
description: Integrity rules for turning current-only asset registers into exact period reconciliation evidence.
---

Dated asset valuations must be explicit append-only observations. Never infer or prefill a historical amount from the undated current register, purchase dates, or persistence timestamps. A correction or reversal must supersede an existing observation rather than mutate it.

**Why:** A current amount copied onto an arbitrary historical date fabricates boundary evidence. Investment gain is also wrong if external capital movement is included in raw opening-to-closing change, and binary-float rounding can corrupt otherwise exact evidence.

**How to apply:** Require an explicit as-of date and independently entered amount. Record external inflows/outflows since the preceding observation so gain is closing minus opening minus inflows plus outflows. Keep stored and aggregated money at two-decimal fixed-point precision; reject sub-cent input rather than rounding it silently.
---
name: MF import stock guardrail
description: How direct-equity stock rows are kept out of mutual-fund portfolios during import
---

Direct equity stocks (e.g. "Faze Three Ltd") were silently importing into mutual-fund
portfolios, forcing repeated manual upload corrections. The guardrail is defense-in-depth.

Rule: classification flags `likelyStock` only when a corporate suffix (Ltd/Inc/Corp/NV/etc.)
is present AND no structural mutual-fund keyword is found. Keep the MF keyword set to
STRUCTURAL tokens only (fund/plan/scheme/etc.) — do NOT add generic sector words
(value/income/pharma) or you create false negatives that let stocks through.

**Why:** a stock named with a generic word ("X Pharma Ltd") was slipping past when the
keyword set was too broad; the suffix+no-keyword combo is the reliable signal.

**How to apply:** Enforce in TWO places, never just the UI — the server bulk-confirm must
re-classify and drop `likelyStock` rows unless `forceInclude`, and must compute totals from
the accepted rows only (not the raw parsed total, which is a stale-total bug). The preview UI
default-excludes flagged rows and ALL aggregates (entity totals, scheme counts,
Cross-Verification parsed value/count + diffs) must recompute from non-excluded rows.
Coerce numeric sums with Number()/Number.isFinite to avoid string concatenation in totals.
Scope: MF import pipeline only — other importers (Private Investments, PE, PMS, Foreign
Stocks) are separate pipelines and intentionally untouched.

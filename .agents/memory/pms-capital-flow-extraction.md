---
name: PMS capital-flow extraction
description: Rules for statement-extracted pms_cash_flows rows — dedupe scope, evidence, and atomicity.
---

Statement import (both the per-fund "Add Statement" flow and create-new import) can extract dated capital flows (INVESTMENT / WITHDRAWAL / DISTRIBUTION) and record them into pms_cash_flows.

**Rule:** Candidate flows must be deduped against ALL existing flows of the fund's group — portfolios with the same normalized name + entityId + currency — keyed by ISO date + type + absolute amount (2dp). Never insert without this check.

**Why:** PMS statements usually repeat the fund's full contribution history, and re-imports create new portfolio rows; without group-wide dedupe every re-import would double-count money movements and corrupt period IRR.

**How to apply:** Any new writer of pms_cash_flows (backfill jobs, other importers) must reuse the normalize/dedupe helpers in the server's pms-capital-flows module, derive the Indian FY (Apr–Mar) label, and carry per-row evidence in description (statement date + filename). For new-portfolio imports the flow inserts belong inside the same transaction as the portfolio/snapshot. Rows the AI returns with unusable date/type/amount are dropped, never guessed.

**Manual corpus rule:** Adding fresh corpus to an existing PMS fund is not merely
a cash-flow entry. Atomically append an investment flow and a dated display
snapshot that increases both invested cost and current value by the contribution,
leaving prior statements unchanged.

**Why:** Cash-flow-only entries affect calculated XIRR but do not update the
fund's visible Invested figure or latest portfolio total.

**How to apply:** Require an existing valuation, reject dates before that latest
valuation or in the future, and let the next imported manager statement replace
the temporary one-for-one display valuation. Never use that temporary snapshot
as the independent XIRR terminal value: the new flow remains visibly excluded
until a later complete statement supplies the post-contribution valuation.

One-time manual history setup must reconcile dated initial investment, subsequent contributions and withdrawals against separately entered statement totals before saving.

**Why:** The user has cumulative amounts in fund statements but needs to supply the dates of individual transfers once, then record only new events. Totals alone do not establish dates or justify invented flows.

**How to apply:** Include active existing events in the tally, preserve paise, skip repeated date/type/amount entries across the mandate group, save atomically, and retain the user's confirmation as manual evidence—not independent statement verification. Do not change historical valuations as a side effect.

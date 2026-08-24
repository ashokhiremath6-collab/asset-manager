---
name: PMS capital-flow extraction
description: Rules for statement-extracted pms_cash_flows rows — dedupe scope, evidence, and atomicity.
---

Statement import (both the per-fund "Add Statement" flow and create-new import) can extract dated capital flows (INVESTMENT / WITHDRAWAL / DISTRIBUTION) and record them into pms_cash_flows.

**Rule:** Candidate flows must be deduped against ALL existing flows of the fund's group — portfolios with the same trimmed-uppercase name + entityId (mirrors the period-performance grouping) — keyed by ISO date + type + absolute amount (2dp). Never insert without this check.

**Why:** PMS statements usually repeat the fund's full contribution history, and re-imports create new portfolio rows; without group-wide dedupe every re-import would double-count money movements and corrupt period IRR.

**How to apply:** Any new writer of pms_cash_flows (backfill jobs, other importers) must reuse the normalize/dedupe helpers in the server's pms-capital-flows module, derive the Indian FY (Apr–Mar) label, and carry per-row evidence in description (statement date + filename). For new-portfolio imports the flow inserts belong inside the same transaction as the portfolio/snapshot. Rows the AI returns with unusable date/type/amount are dropped, never guessed.

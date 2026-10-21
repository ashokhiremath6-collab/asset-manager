---
name: DBS current-view supersession
description: How reconciled DBS snapshots replace overlapping legacy LRS rows without hiding unrelated investments.
---

A reconciled DBS account snapshot supersedes older Wealth Register rows for the same entity when the legacy row belongs to the same account or clearly matches an instrument in the reconciled statement. Keep legacy rows from other accounts or custodians.

**Why:** Legacy Wealth Register buckets can have generic names such as Bonds and Debentures or Equity Mutual Funds, so checking only for “DBS” in the portfolio or holding label leaves duplicate values in current totals. Suppressing every legacy row for the entity would instead hide unrelated foreign investments.

**How to apply:** Perform this only as a current-view projection. Scope by entity, accept only DBS_RECONCILED evidence as authoritative, use account identity first and conservative normalized instrument-name matching for stale account aliases, and never delete the older snapshots. Every current-value surface—including page summaries, dashboard rollups, and holding lists—must apply this same projection before totaling; a route-specific total can silently reintroduce legacy rows.

Masked Wealth Register account IDs may match a DBS account only when the fixed characters and mask length identify exactly one authoritative account for the same owner.

**Why:** Legacy statements can mask digits with `xx`; exact matching then leaves an older copy visible beside its reconciled DBS replacement.

**How to apply:** Treat mask runs as same-length alphanumeric wildcards, require one unique match, and limit this rule to Wealth Register supersession.

Reconciled DBS observations may change statement classification between months. Separate “Mutual Fund” and “Equity” portfolios do not prove separate investments.

**Why:** A later statement reported the same fund securities under Equity, leaving earlier Mutual Fund observations visible and counted alongside them.

**How to apply:** For current views, strictly newer reconciled evidence supersedes older observations only with matching owner, account, exact security identifier and native currency. Preserve all statement history. Manual entries without matching custody identity require explicit review, not name-based merging.
---
name: Family Summary holding-level distribution
description: How /api/family-groups/summary splits DIRECT_EQUITY value across family branches
---
Rule: for DIRECT_EQUITY and FOREIGN_STOCKS (LRS) portfolios, holding-level entity tags override the portfolio-level group/entity assignment; the portfolio's group is only the fallback for untagged rows. Whole-family totals merge each owner's newest eligible snapshot, including snapshots spread across duplicate shared-register portfolio records; they must never select one workspace-wide latest snapshot.

**Why:** a shared equity snapshot can hold rows tagged to multiple family members, and later imports may update only some branches. Selecting only the latest workspace snapshot hid every owner absent from that import; selecting by portfolio record also failed when one register's history was split across shared-user copies.

**How to apply:** any new family aggregation must (1) combine same-register snapshot candidates across duplicate portfolio records, (2) select the newest complete holding set independently per owner, (3) prefer holding-level entity resolution with a fallback group, (4) preserve residual value in the fallback group, and (5) dedupe only within the same ownership scope.

---
name: Family Summary holding-level distribution
description: How /api/family-groups/summary splits DIRECT_EQUITY value across family branches
---
Rule: for DIRECT_EQUITY and FOREIGN_STOCKS (LRS) portfolios, holding-level entity tags override the portfolio-level group/entity assignment; the portfolio's group is only the fallback for untagged rows. Whole-family totals merge each owner's newest eligible snapshot, including snapshots spread across duplicate shared-register portfolio records; they must never select one workspace-wide latest snapshot.

**Why:** a shared equity snapshot can hold rows tagged to multiple family members, and later imports may update only some branches. Selecting only the latest workspace snapshot hid every owner absent from that import; selecting by portfolio record also failed when one register's history was split across shared-user copies.

**How to apply:** any new family aggregation must (1) combine same-register snapshot candidates across duplicate portfolio records, (2) select the newest complete holding set independently per owner, (3) prefer holding-level entity resolution with a fallback group, (4) preserve residual value in the fallback group, and (5) dedupe only within the same ownership scope.

Rule: Family Summary Bank & Cash must use the canonical latest bank-account balance projection, including only unconverted legacy CASH rows. Resolve dedicated accounts by entity ID; use free-text names only for legacy fallback.

**Why:** raw legacy CASH totals diverge after accounts are converted or corrected, so the summary can overstate cash relative to the Bank & Cash register.

**How to apply:** keep the canonical read under bank-cash tenant context. Convert supported native currencies explicitly to INR; exclude and visibly warn on currencies without a valid rate rather than treating their numeric balance as rupees.

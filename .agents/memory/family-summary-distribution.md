---
name: Family Summary holding-level distribution
description: How /api/family-groups/summary splits DIRECT_EQUITY value across family branches
---
Family Summary must follow the same pure-aggregation boundary as Dashboard and consume the same asset-value results. Only family/member grouping differs. No separate pricing, FX conversion, snapshot interpretation or estimated/weighted XIRR is authorised in the summary.

**Why:** The user explicitly confirmed this architecture so that identical scope and valuation basis cannot produce different wealth totals. Previously shared low-level helpers still allowed independently orchestrated calculations to diverge.

**How to apply:** Preserve asset-class identities, source dates, coverage and warnings. Allocate holding owners before the portfolio/primary-family residual, and count unassigned amounts once. If an authoritative owner-slice XIRR is not supplied, show unavailable rather than zero, yield, gain or an average of other returns.

Rule: for DIRECT_EQUITY and FOREIGN_STOCKS (LRS) portfolios, holding-level entity tags override the portfolio-level group/entity assignment; the portfolio's group is only the fallback for untagged rows. Whole-family totals merge each owner's newest eligible snapshot, including snapshots spread across duplicate shared-register portfolio records; they must never select one workspace-wide latest snapshot.

**Why:** a shared equity snapshot can hold rows tagged to multiple family members, and later imports may update only some branches. Selecting only the latest workspace snapshot hid every owner absent from that import; selecting by portfolio record also failed when one register's history was split across shared-user copies.

**How to apply:** any new family aggregation must (1) combine same-register snapshot candidates across duplicate portfolio records, (2) select the newest complete holding set independently per owner, (3) prefer holding-level entity resolution with a fallback group, (4) preserve residual value in the fallback group, and (5) dedupe only within the same ownership scope.

Rule: Family Summary Bank & Cash must use the canonical latest bank-account balance projection, including only unconverted legacy CASH rows. Resolve dedicated accounts by entity ID; use free-text names only for legacy fallback.

**Why:** raw legacy CASH totals diverge after accounts are converted or corrected, so the summary can overstate cash relative to the Bank & Cash register.

**How to apply:** keep the canonical read under bank-cash tenant context. Convert supported native currencies explicitly to INR; exclude and visibly warn on currencies without a valid rate rather than treating their numeric balance as rupees.

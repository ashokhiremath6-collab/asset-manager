---
name: Family Summary holding-level distribution
description: How /api/family-groups/summary splits DIRECT_EQUITY value across family branches
---
Rule: for DIRECT_EQUITY and FOREIGN_STOCKS (LRS) portfolios, holding-level entity tags override the portfolio-level group/entity assignment; the portfolio's group is only the fallback for untagged rows. (HOLDING_ENTITY_TYPES set in the summary route controls which types get this.)

**Why:** a shared equity snapshot (one Excel upload, one portfolio row) holds rows tagged to multiple family members. When the portfolio itself is assigned to a group, distribution used to skip holding tags entirely and roll everyone's stocks into one branch (Varun's stocks vanished from his summary, Aug 2026).

**How to apply:** any new "distribute portfolio to family branch" logic must (1) prefer per-holding entity resolution with a fallback group, (2) preserve value — assign the residual `snapshot.totalValue − Σholding.currentValue` to the fallback group, and (3) use one canonical dedup key shape across the slice path and the assigned single-group path, or duplicates counted via different paths double-count.

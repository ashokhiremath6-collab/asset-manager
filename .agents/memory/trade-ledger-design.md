---
name: Trade ledger design
description: Decisions for the trade_transactions buy/sell ledger and realised gains
---
- Realised gain is captured at sell time from avg cost BEFORE the holding is reduced/deleted; sell price falls back to market price if not given.
- Trade dates are stored in **IST** — Indian FY (Apr–Mar) grouping breaks with UTC around Apr 1.
- Deleting a ledger row is record-only; it never reverses the holding change. UI warns accordingly.
- **Why:** ledger must survive full exits; snapshots lose sold holdings entirely.
- New tenant-owned tables need both an RLS policy block in the rls script AND their routes wrapped in the tenant DB context, or writes fail / reads go empty once RLS is enforced.
- The whole manual trade (snapshot selection/creation, holding mutation, snapshot total, ledger insert) runs in one tenant-context transaction so any failure rolls back the entire trade.

---
name: AMFI publication progress
description: A current date somewhere in NAVAll does not mean held schemes have finished updating.
---
Do not treat the maximum date in AMFI NAVAll as evidence that the entire NAV refresh is complete.

**Why:** AMFI updates schemes progressively. A live feed can contain a small subset dated today while most active schemes still have older NAVs; a later fetch contains many more current entries. The feed also retains historical inactive schemes, so requiring every feed row to be current is not a valid alternative.

**How to apply:** Keep bounded refreshes available while publication progresses, assess held schemes individually, and preserve actual observation dates. Autoscale readers must also pick up newer persisted NAV snapshots rather than retaining an in-memory snapshot indefinitely.

For the current mutual-fund portfolio and owner XIRRs, accept NAVs at most one Indian working day old, including mixed dates within that window.

**Why:** The user explicitly approved a one-working-day NAV tolerance for portfolio XIRR instead of identical closing dates, and clarified that weekends and holidays must be excluded.

**How to apply:** Label mixed-date results as estimates and retain actual terminal-flow dates. Exclude weekends and published Indian market holidays when counting age. Reject older, future or missing dates; do not waive cash-flow, identity or currency checks.
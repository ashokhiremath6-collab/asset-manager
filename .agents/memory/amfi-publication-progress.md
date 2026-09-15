---
name: AMFI publication progress
description: A current date somewhere in NAVAll does not mean held schemes have finished updating.
---
Do not treat the maximum date in AMFI NAVAll as evidence that the entire NAV refresh is complete.

**Why:** AMFI updates schemes progressively. A live feed can contain a small subset dated today while most active schemes still have older NAVs; a later fetch contains many more current entries. The feed also retains historical inactive schemes, so requiring every feed row to be current is not a valid alternative.

**How to apply:** Keep bounded refreshes available while publication progresses, assess held schemes individually, and preserve actual observation dates. Autoscale readers must also pick up newer persisted NAV snapshots rather than retaining an in-memory snapshot indefinitely.

For mutual-fund portfolio and owner XIRRs, use all available valid dated valuations, including older statement-only values. Do not block the result based on valuation age.

**Why:** On 2026-09-16 the user replaced the earlier one-working-day eligibility rule with calculation from available data; statement-only investments do not publish daily AMFI NAVs.

**How to apply:** Label older or mixed-date results as estimates and disclose the valuation date range. Keep actual terminal-flow dates. Still reject future, invalid or missing dates and incomplete cash-flow, identity or currency coverage. Holiday-calendar availability must not block calculation.

Keep the one-working-day rule for NAV freshness labels and overlay eligibility, separate from XIRR calculation eligibility.

**Why:** The old three-calendar-day overlay rejected Friday NAVs after a Monday holiday, replacing them with old statement valuations and blocking XIRR despite its correct working-day check.

NAV refresh must remain independent of the stock worker, its lease/budgets, and tenant-query pool. Wake the bounded worker on cache reads as well as timer ticks, without making page requests await the provider.

**Why:** Live stock-cache timeouts prevented AMFI refresh from starting; autoscale wake-ups and portfolio-query contention made development-only timer verification insufficient.
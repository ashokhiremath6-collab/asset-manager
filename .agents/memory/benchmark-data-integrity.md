---
name: Official benchmark data integrity
description: Benchmark comparison requirements and external-data access constraints.
---

The user chose each fund's official TRI benchmark, matched to its investment cash flows and terminal valuation date. Do not substitute index-fund NAVs or price-only indices.

**Why:** Index-fund NAV includes fees/tracking differences, and a simple index CAGR does not reproduce multiple investments or withdrawals. Existing benchmark-labelled feeds are not proof of actual index history.

**How to apply:** Verify source provenance and date/cash-flow coverage before enabling underperformance colouring. During investigation on 2026-09-12, BSE historical PR/TR downloads required login and the documented legacy NSE TRI endpoint did not yield usable JSON. Recheck authorised provider access rather than assuming old endpoint documentation works; do not bypass login.
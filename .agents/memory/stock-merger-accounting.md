---
name: Merger share accounting
description: Non-cash exchanges, carried cost, fractional cash, and conservative return calculations.
---

Merger share receipts and surrenders are non-cash movements, never synthetic BUY/SELL transactions. Convert only the same owner's exact original position, or explicitly enter an absent predecessor. Preserve original cost and purchase dates; allocate fractional-share cost separately from actual cash received.

**Why:** Treating merger receipts as new purchases invents contributions and resets investment history. Normal transaction reversals can restore shares to the wrong position or undo just half of an exchange.

Only undo a complete merger atomically, and block undo after later transactions, corrected holdings, or superseding statements. Keep original evidence and reversal records.

**Why:** A later sale can consume allotted shares, so restoring earlier balances in isolation would corrupt the current position.

Do not derive a saved-purchase cash flow from a merger holding's carried cost. Per-security merger XIRR remains explicitly unavailable until predecessor cash-flow continuity is supported.

**Why:** Acquisition cost and its earliest date do not establish the complete dated cash flows of a merged investment; plausible annualized figures would be misleading.

**How to apply:** Preserve these boundaries in entry, undo, import matching, performance projections and statement re-imports. A history adapter must not silently reinterpret non-cash legs or discard fractional cash.

A demerger retains the original company's shares and adds a second company's shares. Split the existing acquisition cost using the company's published cost allocation, never the entitlement ratio or current market-value ratio. Keep ownership and original acquisition dates, and undo both sides together.

**Why:** The user explicitly needs original and newly allotted shares to coexist. Treating this as a full merger removes a legitimate holding; assigning the entire original cost to both companies double-counts investment.

**How to apply:** Require the actual allotment and cost-allocation evidence before saving. If subsequent trades changed the original position, reconcile eligibility and acquisition cost at the action date rather than applying a historical split to today's changed basis. Preserve conservative XIRR treatment until predecessor flow continuity is supported.
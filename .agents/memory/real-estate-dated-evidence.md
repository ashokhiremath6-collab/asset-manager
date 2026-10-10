---
name: Real-estate dated evidence
description: Why property historical reporting requires exact dated marks and explicit movements.
---

The current Real Estate XIRR column uses the saved purchase price as one outflow on the purchase date and the current property value as one inflow on today's IST date. The date advances automatically; periodic revaluations change the current value.

**Why:** On 2026-10-10 the user explicitly rejected the separate-ledger requirement for this column and instructed: "Use current date always. There will be periodic revaluations." This supersedes their earlier fixed valuation-date instruction.

**How to apply:** Apply this valuation-only convention to the current register's XIRR, including aggregate cash-flow XIRR. Exclude rent, expenses, taxes and financing and disclose that basis. Do not treat these calculation inputs as saved historical transactions or valuation observations.

Real-estate history must use exact dated property valuations, explicit cash flows and retained dated capital improvements. Purchase price/date, monthly rent, loan outstanding, status and edit timestamps cannot create period evidence.

**Why:** Current property metadata does not establish prior market value, actual rent received, debt drawdowns or repayments, expenses, taxes, sale proceeds, or the date of any movement. Treating those fields as history would manufacture cash flows and could misstate both gain and XIRR.

**How to apply:** Require exact boundary marks and reconcile today's mark to the current register value. Count only active correction-chain cash flows and improvements in the open-after/closed-through period. Keep missing boundaries unavailable, retain removed-property evidence, and never infer a zero from removal or sold status. Disclose that rent, expense, debt-flow and sale completeness is not verified.
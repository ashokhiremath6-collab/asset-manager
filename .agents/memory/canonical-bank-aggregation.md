---
name: Canonical bank aggregation
description: Shared accounting source for Bank & Cash totals across wealth screens
---

All net-worth and family-wealth summaries must use the canonical latest bank-account balance projection. Converted legacy CASH holdings must be suppressed; only genuinely unconverted legacy rows may remain.

**Why:** mixing the old equity-line CASH register with canonical bank accounts made Dashboard and Family Summary show different totals for the same family scope.

**How to apply:** use the shared bank-account summary and native-currency-to-INR conversion path, filter canonical rows by entity ID, use name matching only for unconverted legacy rows, and exclude currencies whose conversion rate is unavailable.

Treat bank-statement receipts as cash movements, not investment income or profits, until supporting investment evidence establishes the breakdown. A statement generated during its final calendar day does not establish that day's end-of-day closing balance.

**Why:** fund receipts can mix returned capital and income, and same-day statements can omit later transactions. Promoting either assumption into performance reporting would manufacture financial facts.

**How to apply:** retain source narrations without inferring tax/return classifications, and require complete dated statement coverage before presenting closing-to-closing cash comparisons.

Balance postings serialized by an account lock must use actual posting time for same-date ordering, not transaction-start time.

**Why:** PostgreSQL `now()` is fixed at transaction start. A transaction that started earlier but waited for a lock can post later with an older timestamp, making the canonical latest-balance reader select a superseded balance. Several postings inside one transaction also share that timestamp.

**How to apply:** use a wall-clock posting timestamp, such as `clock_timestamp()`, for append-only balance adjustments after acquiring the account lock. Preserve the bank evidence date separately; a correction must not manufacture an investment valuation.

Present frequent bank uploads as one consolidated running statement per account, with original sources secondary to that view. Historical Bank Cash snapshots must use dated transaction evidence, not today's latest account balance.

**Why:** The user explicitly wants incremental uploads to support balances on past portfolio dates and a Bank Cash-only bridge. Consolidation means one evolving financial history, not rewriting bank-issued PDFs or extending this work to other asset classes.

**How to apply:** Count overlapping transactions once; use quiet-day balances only inside confirmed statement coverage. Preserve gaps and provisional final days as unavailable end-of-day snapshots. Keep currency totals separate and incomplete account totals visibly partial. The bridge is opening close plus credits minus debits equals closing close; do not treat cash movement as investment profit.

When adding bank cash to the total date-to-date bridge, bank credits and debits explain movement; a zero residual is a reconciliation convention, not verified zero income. Do not compute combined XIRR from bank boundary balances without properly classified dated cash flows.

**Why:** Bank receipts can contain principal, income and transfers. Treating all receipts as earnings, or calculating XIRR from just opening and closing cash, invents investment performance.

**How to apply:** Reuse the bank section's complete-coverage projection, retain missing accounts as unavailable, label cash inflows/outflows honestly, and leave bank-inclusive aggregate XIRR unavailable until an independently supported cash-flow model exists.
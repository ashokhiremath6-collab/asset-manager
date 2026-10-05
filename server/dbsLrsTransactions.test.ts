import test from "node:test";
import assert from "node:assert/strict";
import {
  economicLrsCashFlows,
  normalizeDbsLrsTransactions,
  reconcileLrsCash,
  reconcileLrsHoldings,
} from "./dbs-lrs-transactions";

const normalize = (rows: any[]) => normalizeDbsLrsTransactions(rows).rows;

test("priced pending purchases are evidence, not settled quantity or return cash flow", () => {
  const input = { reference: "PENDING-1", transactionDate: "2026-09-17", valueDate: "2026-10-01",
    action: "BUY", securityCode: "XS0000000004", securityName: "Synthetic pending note",
    quantity: 500, amount: 500, currency: "USD", legKind: "SECURITY",
    settlementStatus: "PENDING", pendingAfterClose: true };
  const result = normalizeDbsLrsTransactions([input]);
  assert.deepEqual(result.errors, []);
  assert.equal(result.rows[0].signedCashAmount, null);
  assert.deepEqual(economicLrsCashFlows(result.rows), []);
  assert.equal(reconcileLrsHoldings([], [], result.rows).reconciled, true);
  for (const invalid of [{ amount: null }, { amount: 0 }, { pendingAfterClose: false }, { credit: 500 }]) {
    assert.match(normalizeDbsLrsTransactions([{ ...input, ...invalid }]).errors[0], /inconsistent settlement/);
  }
});

test("DBS rows retain paired cash/security legs without double-counting XIRR", () => {
  const rows = normalize([
    { reference: "REF-1", transactionDate: "2025-01-03", valueDate: "2025-01-05", action: "SUBSCRIPTION", securityCode: "FUND-X", securityName: "Global Fund", quantity: 10, price: 12, currency: "USD", debit: 120, cashAccount: "CASH-A", rowOrdinal: 2, legKind: "SECURITY", tableSource: "Fund Transactions" },
    { reference: "REF-1", transactionDate: "2025-01-03", valueDate: "2025-01-05", action: "SUBSCRIPTION", securityCode: "FUND-X", securityName: "Global Fund", quantity: 10, price: 12, currency: "USD", debit: 120, cashAccount: "CASH-A", rowOrdinal: 7, legKind: "CASH", tableSource: "Cash Transactions" },
  ]);
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].rowFingerprint, rows[1].rowFingerprint);
  assert.equal(rows[0].linkedEventId, rows[1].linkedEventId);
  assert.deepEqual(economicLrsCashFlows(rows).map(({ amount, currency }) => ({ amount, currency })), [
    { amount: -120, currency: "USD" },
  ]);
});

test("quantity reconciliation supports subscription, redemption and split", () => {
  const rows = normalize([
    { reference: "A", transactionDate: "2025-01-01", action: "SUBSCRIPTION", securityCode: "SEC-1", securityName: "Security", quantity: 3, currency: "USD", amount: 30, legKind: "SECURITY" },
    { reference: "B", transactionDate: "2025-01-02", action: "SPLIT", securityCode: "SEC-1", securityName: "Security", quantity: 5, currency: "USD", amount: 0, legKind: "SECURITY" },
    { reference: "C", transactionDate: "2025-01-03", action: "REDEMPTION", securityCode: "SEC-1", securityName: "Security", quantity: 2, currency: "USD", amount: 20, legKind: "SECURITY" },
  ]);
  const result = reconcileLrsHoldings(
    [{ securityCode: "SEC-1", securityName: "Security", quantity: 4 }],
    [{ securityCode: "SEC-1", securityName: "Security", quantity: 10 }],
    rows,
  );
  assert.equal(result.available, true);
  assert.equal(result.reconciled, true);
});

test("cash reconciliation is independent by account and native currency", () => {
  const rows = normalize([
    { reference: "D", transactionDate: "2025-02-01", action: "DIVIDEND", securityName: "Security", quantity: 0, currency: "USD", credit: 5, cashAccount: "CASH-A", legKind: "CASH" },
    { reference: "E", transactionDate: "2025-02-01", action: "FEE", securityName: "", quantity: 0, currency: "SGD", debit: 2, cashAccount: "CASH-A", legKind: "CASH" },
  ]);
  const result = reconcileLrsCash(
    { "CASH-A:USD": 10, "CASH-A:SGD": 10 },
    { "CASH-A:USD": 15, "CASH-A:SGD": 8 },
    rows,
  );
  assert.equal(result.reconciled, true);
  assert.equal(result.accounts.length, 2);
});

test("missing prior trusted state is explicit and invalid split cash is rejected", () => {
  assert.equal(reconcileLrsHoldings(null, [], []).available, false);
  assert.equal(reconcileLrsCash(null, {}, []).available, false);
  const result = normalizeDbsLrsTransactions([
    { transactionDate: "2025-01-01", action: "SPLIT", securityName: "Security", quantity: 2, currency: "USD", credit: 1, legKind: "SECURITY" },
  ]);
  assert.equal(result.rows.length, 0);
  assert.match(result.errors[0], /split.*cash/i);
});

test("FX legs remain separate across currencies", () => {
  const rows = normalize([
    { reference: "FX-1", transactionDate: "2025-01-01", action: "FX_OUT", currency: "USD", debit: 100, cashAccount: "A", legKind: "FX" },
    { reference: "FX-1", transactionDate: "2025-01-01", action: "FX_IN", currency: "SGD", credit: 135, cashAccount: "A", legKind: "FX" },
  ]);
  assert.deepEqual(economicLrsCashFlows(rows).map(row => [row.currency, row.amount]), [["USD", -100], ["SGD", 135]]);
});
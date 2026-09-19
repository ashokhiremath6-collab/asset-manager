import { test } from "node:test";
import assert from "node:assert/strict";
import { groupTransactionExecutions } from "./transaction-display-groups";

const first = { id: "first", tenantId: "tenant", contractNoteImportId: "note", tradeDate: "2026-09-17",
  entityId: "owner", portfolioId: "book", currency: "INR", action: "SELL", isin: "INE123",
  quantity: 10, price: 10, amount: 100 };
const second = { ...first, id: "second", quantity: 30, price: 20, amount: 600 };
const current = new Set(["first", "second"]);

test("execution groups total stated amounts and use quantity-weighted prices without mutating the ledger", () => {
  const before = JSON.stringify([first, second]);
  const groups = groupTransactionExecutions([first, second], current);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].summary.quantity, 40);
  assert.equal(groups[0].summary.amount, 700);
  assert.equal(groups[0].summary.price, 17.5);
  assert.equal(groups[0].rows[0], first);
  assert.equal(JSON.stringify([first, second]), before);
});
test("different owners, dates, notes, securities, directions, books, currencies and accounts stay separate", () => {
  for (const [key, value] of Object.entries({
    tenantId: "other", entityId: "other", tradeDate: "2026-09-18", contractNoteImportId: "other",
    isin: "INE999", action: "BUY", portfolioId: "other", currency: "USD", accountId: "other",
    appliedHoldingId: "other", exchange: "BSE", reconciliationStatus: "CONFLICT",
  })) {
    assert.equal(groupTransactionExecutions([first, { ...second, [key]: value }], current).length, 2, key);
  }
});
test("manual, superseded, reversal and unidentified rows are never merged", () => {
  assert.equal(groupTransactionExecutions([first, second], new Set(["first"])).length, 2);
  for (const patch of [{ contractNoteImportId: null }, { reversalOfTransactionId: "old" }, { isin: null }]) {
    assert.equal(groupTransactionExecutions([{ ...first, ...patch }, { ...second, ...patch }], current).length, 2);
  }
});
test("missing amounts and prices remain unavailable rather than becoming misleading subtotals", () => {
  const [group] = groupTransactionExecutions([first, { ...second, amount: null, price: null }], current);
  assert.equal(group.summary.quantity, 40);
  assert.equal(group.summary.amount, null);
  assert.equal(group.summary.price, null);
});
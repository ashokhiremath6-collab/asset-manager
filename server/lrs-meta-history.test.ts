import assert from "node:assert/strict";
import test from "node:test";
import { applyConfirmedMetaHistory } from "./lrs-reviewed-calculation";

const facts: Array<[string, string, string, number, number | null, number]> = [
  ["8d3a143e-11bf-471e-a6ea-c9a3be4957c8", "BUY", "2020-08-10", 70, 274.53, 19217.1],
  ["4c42c128-cc33-490a-9642-9d81028300a3", "BUY", "2021-03-31", 240, 121.12, 29068.8],
  ["f96d3fc1-2c57-40ff-b704-795fc5630092", "BUY", "2021-05-21", 150, 299.12, 44868],
  ["ff991f37-b45c-413d-9a76-6480c34b4118", "SELL", "2025-11-04", 50, 636.04, 31802],
  ["22733f4d-52c5-4c3b-a924-dedb23c5b2d0", "SELL", "2025-11-05", 19, 630.96, 11988.24],
  ["fb12bc17-6591-42e1-9678-a2bd9a6e7a92", "SELL", "2025-11-10", 200, 630.05, 126010],
  ["0088f5c8-1f04-4354-a0e2-aa20a071013e", "BUY", "2026-05-18", 60, 614.08, 36844.8],
  ["47d703ce-65b8-45d4-8000-2e17b4580bf3", "BUY", "2026-06-03", 80, 614.08, 49126.4],
  ["767c6b34-ac1d-4763-b40f-de996fa68667", "SELL", "2026-08-07", 0, null, 1974535.6],
];
const rows = () => facts.map(([id, action, tradeDate, quantity, price, amount]) => ({
  id, action, tradeDate, quantity, price: price == null ? null : Math.fround(price),
  amount: Math.fround(amount), currency: "USD", tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62", portfolioId: "portfolio", appliedHoldingId: "meta",
  legKind: quantity === 0 ? "CASH" : null, linkedEventId: quantity === 0 ? "old-sale" : null,
  signedCashAmount: quantity === 0 ? Math.fround(20793.34) : null,
}));
test("confirmed Meta history restores the sale, exact dates and cash amounts without changing originals", () => {
  const source = rows();
  const before = JSON.stringify(source);
  const result = applyConfirmedMetaHistory(source);
  assert.equal(result.filter(row => row.action === "BUY").reduce((sum, row) => sum + row.quantity, 0), 600);
  assert.equal(result.filter(row => row.action === "SELL").reduce((sum, row) => sum + row.quantity, 0), 304);
  assert.equal(result[0].tradeDate, "2020-09-10");
  assert.equal(result[2].amount, 47074.50);
  assert.equal(result[7].amount, 49329.08);
  assert.equal(result[8].tradeDate, "2026-08-06");
  assert.equal(result[8].signedCashAmount, 20793.34);
  assert.equal(result.length, 9);
  assert.equal(JSON.stringify(source), before);
});
test("later corrections, incomplete evidence and unrelated owners cannot acquire the Meta repair", () => {
  const revised = rows(); revised[0].quantity = 71;
  assert.equal(applyConfirmedMetaHistory(revised), revised);
  const other = rows().map(row => ({ ...row, entityId: "another-owner" }));
  assert.equal(applyConfirmedMetaHistory(other), other);
  const incomplete = rows().slice(1);
  assert.equal(applyConfirmedMetaHistory(incomplete), incomplete);
});

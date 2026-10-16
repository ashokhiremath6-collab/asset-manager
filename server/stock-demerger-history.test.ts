import { test } from "node:test";
import assert from "node:assert/strict";
import { replayDemergerHistory } from "./stock-demerger-history";
import type { DirectEquityLedgerRow } from "./direct-equity-complete-history";

const row = (id: string, action: string, date: string, quantity: number, amount: number): DirectEquityLedgerRow =>
  ({ id, action, tradeDate: date, quantity, amount });

test("eligible lots retain acquisition dates through partial sales and later re-entry", () => {
  const rows = [row("a", "BUY", "2020-01-01", 100, 1000), row("b", "BUY", "2021-01-01", 100, 3000),
    row("c", "SELL", "2022-01-01", 100, 2500), row("d", "BUY", "2024-01-01", 100, 5000),
    row("e", "SELL", "2025-01-01", 100, 6000)];
  const result = replayDemergerHistory(rows, "2023-01-01", 25);
  assert.deepEqual(result.eligible, { quantity: 100, cost: 2000 });
  assert.deepEqual(result.allocatedLots.map(l => [l.date, l.cost]), [["2020-01-01", 125], ["2021-01-01", 375]]);
  assert.deepEqual(result.current, { quantity: 100, cost: 3250 });
  assert.equal(result.purchaseDate, "2020-01-01");
});
test("complete exit before record date gives no eligibility, later exit does not invent current shares", () => {
  const rows = [row("a", "BUY", "2020-01-01", 100, 1000), row("b", "SELL", "2024-01-01", 100, 2000)];
  assert.equal(replayDemergerHistory(rows, "2025-01-01", 30).eligible.quantity, 0);
  assert.equal(replayDemergerHistory(rows, "2023-01-01", 30).current.quantity, 0);
});
test("selling original shares between eligibility and allotment does not cancel the new-share entitlement", () => {
  const eligibility = "2026-07-22", allotment = "2026-07-28";
  for (const sold of [60, 100]) {
    const original = replayDemergerHistory([
      row("purchase", "BUY", "2025-01-01", 100, 1000),
      row("later-sale", "SELL", "2026-07-24", sold, sold * 15),
    ], eligibility, 30);
    assert.equal(original.eligible.quantity, 100);
    assert.equal(original.current.quantity, 100 - sold);
    const receiving = replayDemergerHistory([], eligibility, 0,
      { date: allotment, quantity: 50, cost: 300 });
    assert.equal(receiving.current.quantity, 50);
    assert.equal(receiving.current.cost, 300);
  }
});
test("receiving-company trades are replayed with the allotted shares rather than resetting later history", () => {
  const rows = [row("buy", "BUY", "2024-01-01", 100, 6000), row("sell", "SELL", "2026-08-05", 100, 12000)];
  const result = replayDemergerHistory(rows, "2026-08-01", 0,
    { date: "2026-08-01", quantity: 200, cost: 3000 });
  assert.equal(result.current.quantity, 200);
  assert.ok(Math.abs(result.current.cost - 6000) < 1e-6);
  assert.equal(result.realized, 9000);
});
test("missing payments, oversales, unsupported corporate actions and ambiguous same-day ordering fail closed", () => {
  for (const rows of [
    [row("buy", "BUY", "2020-01-01", 100, 0)],
    [row("sell", "SELL", "2020-01-01", 100, 1000)],
    [row("split", "SPLIT", "2020-01-01", 100, 0)],
    [row("buy", "BUY", "2020-01-01", 100, 1000), row("sell", "SELL", "2020-01-01", 10, 100)],
  ]) assert.throws(() => replayDemergerHistory(rows, "2021-01-01", 30));
});

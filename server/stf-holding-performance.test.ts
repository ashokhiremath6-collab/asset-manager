import test from "node:test";
import assert from "node:assert/strict";
import { attachStfHoldingPerformance } from "./stf-holding-performance";
const owners = [{ id: "owner", name: "Owner" }];
const holding = { id: "fund", tenantId: "tenant", bucket: "STF", name: "Liquid Fund",
  entityName: "Owner", quantity: 100, purchaseValue: 1000, currentValue: 1100,
  purchaseDate: "2025-01-01", asOfDate: "2026-01-01" };
const buy = { id: "buy", tenantId: "tenant", entityId: "owner", portfolioId: null,
  appliedHoldingId: "fund", name: "Liquid Fund", tradeDate: "2025-01-01",
  currency: "INR", action: "BUY", quantity: 100, price: 10, amount: 1000 };
const run = (row: any = holding, trades: any[] = [], marks: any[] = [], flows: any[] = []) =>
  attachStfHoldingPerformance([row], trades, owners, marks, flows, "2026-02-01")[0];

test("dated saved purchase basis and explicitly linked STF ledger populate XIRR without writes", () => {
  const before = structuredClone({ holding, buy });
  assert(Math.abs(run().irrPct - 10) < 0.01);
  const linked = run(holding, [buy]);
  assert(Math.abs(linked.irrPct - 10) < 0.01);
  assert.equal(linked.performance.calculationStatus, "ok");
  assert.equal(linked.performance.aggregateFlows.length, 2);
  assert.deepEqual({ holding, buy }, before);
});

test("undated, future, unmatched or conflicting evidence cannot generate a guessed XIRR", () => {
  for (const result of [
    run({ ...holding, asOfDate: null }),
    run({ ...holding, asOfDate: "2027-01-01" }),
    run({ ...holding, entityName: "Unknown" }),
    run(holding, [{ ...buy, entityId: "other-owner" }]),
    run(holding, [{ ...buy, quantity: 5000 }]),
    run(holding, [{ ...buy, appliedHoldingId: null }]),
  ]) {
    assert.equal(result.irrPct, null);
    assert(result.performance.unavailableReason);
  }
});

test("a saved matching mark supplies its actual date; net manual flows replace, not duplicate, a summary purchase", () => {
  const row = { ...holding, asOfDate: null };
  const mark = { id: "mark", tenantId: "tenant", entityId: "owner", assetId: "fund",
    currency: "INR", valuationDate: "2026-01-01", amount: "1100" };
  assert(Math.abs(run(row, [], [mark]).irrPct - 10) < 0.01);
  assert.equal(run(row, [], [{ ...mark, amount: "1200" }]).irrPct, null);
  const flow = { id: "cash-buy", tenantId: "tenant", entityId: "owner", assetId: "fund",
    currency: "INR", date: "2025-01-01", type: "INVESTMENT", amount: "1000" };
  const result = run(row, [], [mark], [flow]);
  assert.equal(result.performance.aggregateFlows.length, 2);
  assert.equal(result.performance.includedFlowCount, 2);
  assert(Math.abs(result.irrPct - 10) < 0.01);
  assert.equal(run(holding, [buy], [], [flow]).irrPct, null);
});

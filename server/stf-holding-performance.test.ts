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
  attachStfHoldingPerformance([row], trades, owners, marks, flows, "2026-01-01")[0];

test("dated saved purchase basis and explicitly linked STF ledger populate XIRR without writes", () => {
  const before = structuredClone({ holding, buy });
  assert(Math.abs(run().irrPct - 10) < 0.01);
  const linked = run(holding, [buy]);
  assert(Math.abs(linked.irrPct - 10) < 0.01);
  assert.equal(linked.performance.calculationStatus, "ok");
  assert.equal(linked.performance.aggregateFlows.length, 2);
  assert.deepEqual({ holding, buy }, before);
});

test("unmatched or conflicting history remains unavailable under the current-value assumption", () => {
  for (const result of [
    run({ ...holding, entityName: "Unknown" }),
    run(holding, [{ ...buy, entityId: "other-owner" }]),
    run(holding, [{ ...buy, quantity: 5000 }]),
    run(holding, [{ ...buy, appliedHoldingId: null }]),
  ]) {
    assert.equal(result.irrPct, null);
    assert(result.performance.unavailableReason);
  }
});

test("matching marks retain their source dates; net manual flows replace, not duplicate, a summary purchase", () => {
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

test("undated and older saved marks use today's value without rewriting source dates", () => {
  for (const sourceDate of [null, "2025-06-01"]) {
    const row = { ...holding, asOfDate: sourceDate };
    const before = structuredClone(row);
    const result = run(row);
    assert(Math.abs(result.irrPct - 10) < 0.01);
    assert.equal(result.performance.asOfDate, "2026-01-01");
    assert.equal(result.performance.aggregateFlows.at(-1).date, "2026-01-01");
    assert.match(result.performance.calculationBasis, /User-approved current-value assumption/);
    assert.deepEqual(row, before);
    assert.equal(result.asOfDate, sourceDate);
  }
});

test("a redemption after the saved mark is included in today's reconciled XIRR", () => {
  const row = { ...holding, asOfDate: "2025-06-01", quantity: 60, currentValue: 660 };
  const sale = { ...buy, id: "sale", action: "SELL", tradeDate: "2025-09-15",
    quantity: 40, price: 11, amount: 440 };
  const result = run(row, [buy, sale]);
  assert.equal(result.performance.calculationStatus, "ok");
  assert.equal(result.performance.asOfDate, "2026-01-01");
  assert.equal(result.performance.aggregateFlows.length, 3);
  assert(result.performance.aggregateFlows.some((flow: any) =>
    flow.date === "2025-09-15" && flow.amount === 440));
  // A mismatch must exceed the existing ₹2,000 immaterial-difference policy.
  assert.equal(run({ ...row, quantity: 50, currentValue: 66000 }, [buy, sale]).irrPct, null);
  const tomorrow = { ...sale, tradeDate: "2026-01-02" };
  const futureResult = run(row, [buy, tomorrow]);
  assert.equal(futureResult.performance.afterValuationFlowCount, 1);
  assert(!futureResult.performance.aggregateFlows?.some((flow: any) => flow.date > "2026-01-01"));
});

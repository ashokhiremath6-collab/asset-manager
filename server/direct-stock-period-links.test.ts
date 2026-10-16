import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDatedStockHistory } from "./direct-stock-dated-history";
import { mapDirectStockDatedRows, directStockDatedGroupXirr, directStockDatedPairReturns } from "../client/src/lib/direct-stock-dated-view";

const from = "2026-04-01", to = "2026-10-14";
const security = (side?: "SOURCE" | "RECEIVING"): any => ({
  name: side || "Reviewed exit", entityId: "owner", entityName: "Owner", currency: "INR",
  securityKey: side || "exit",
  quantityReconciliation: { status: "MATCHED", ledgerQuantity: 0, currentQuantity: 0 },
  workingHistory: {
    portfolioId: "book", issues: [], currentPositionQuantity: side === "SOURCE" ? 10 : side ? 3 : null,
    events: side === "SOURCE" ? [
      { id: "out", action: "MERGER_OUT", date: "2026-07-22", quantity: 10, amount: 0 },
      { id: "retained", action: "MERGER_IN", date: "2026-07-22", quantity: 10, amount: 0 },
    ] : side ? [
      { id: "received", action: "MERGER_IN", date: "2026-07-28", quantity: 3, amount: 0 },
    ] : [
      { id: "sale", action: "SELL", date: "2026-05-14", quantity: 10, amount: 120 },
    ],
    ...(side ? { demerger: { side, eventId: "approved", actionDate: "2026-07-28",
      eligibilityDate: "2026-07-22", allocationPercent: 13.44, receivedQuantity: 3,
      carriedCost: 13.44, fractionalCash: 0, fractionalCost: 0, cashDate: null,
      sourceRows: [], receivingRows: [] } } : {}),
  },
});
const value = async (_s: any, quantity: number, date: string): Promise<any> =>
  ({ marketValue: quantity * 10, priceDate: date, source: "historical_stock_close" });

test("approved opening plus complete exit establishes zero without inventing an acquisition date", async () => {
  const s = security();
  s.openingPositionEvidence = { quantity: 10, cost: 90, purchaseDate: null, asOfDate: "2026-03-08", sourceHoldingIds: ["reviewed"] };
  const result = await buildDatedStockHistory({ from, to, today: to, securities: [s], value });
  assert.equal(result.investments[0].status, "ok");
  assert.equal(result.investments[0].openingQuantity, 10);
  assert.equal(result.investments[0].closingQuantity, 0);
  assert.equal(result.investments[0].startValue, 100);
  assert.deepEqual(result.investments[0].flows, [{ date: "2026-05-14", amount: 120 }]);
  assert.notEqual(result.investments[0].irrPct, null);
  const earlier = await buildDatedStockHistory({ from: "2025-04-01", to, today: to, securities: [s], value });
  assert.equal(earlier.investments[0].status, "ok");
  assert.equal(earlier.investments[0].periodStartDate, "2026-03-08");
  assert.equal(earlier.investments[0].valuationEstimated, true);
  assert.match(earlier.investments[0].historyEvidenceNote!, /no earlier shares or purchase cash flow/);
  const rows = mapDirectStockDatedRows(earlier.investments, ["owner"], false, "alphabetical",
    { from: "2025-04-01", to });
  assert.equal(rows[0].historicalPerformance.xirrFlows[0].date, "2026-03-08");
  assert.equal(directStockDatedGroupXirr(rows, true)["all-holdings"].value, earlier.totals[0].irrPct);
  const beforeStatement = await buildDatedStockHistory({ from: "2026-02-01", to: "2026-02-01",
    today: to, securities: [s], value });
  assert.equal(beforeStatement.investments[0].status, "unavailable");
  const missing = await buildDatedStockHistory({ from, to, today: to, securities: [security()], value });
  assert.equal(missing.investments[0].status, "unavailable");
});

test("a partial sale retains the remaining closing shares and actual sale proceeds", async () => {
  const s = security();
  s.workingHistory.currentPositionQuantity = 6;
  s.workingHistory.events[0].quantity = 4;
  s.workingHistory.events[0].amount = 48;
  const result = await buildDatedStockHistory({ from, to, today: to, securities: [s], value });
  const r = result.investments[0];
  assert.equal(r.status, "ok");
  assert.equal(r.openingQuantity, 10);
  assert.equal(r.closingQuantity, 6);
  assert.equal(r.startValue, 100);
  assert.equal(r.endValue, 60);
  assert.deepEqual(r.flows, [{ date: "2026-05-14", amount: 48 }]);
  assert.notEqual(r.irrPct, null);
});

test("intact reviewed demerger pair contributes real opening and closing values, with no synthetic cash", async () => {
  const result = await buildDatedStockHistory({ from, to, today: to,
    securities: [security("SOURCE"), security("RECEIVING")], value });
  assert.ok(result.investments.every(r => r.status === "ok"));
  assert.equal(result.investments.find(r => r.name === "RECEIVING")!.openingQuantity, 0);
  assert.equal(result.totals[0].startValue, 100);
  assert.equal(result.totals[0].endValue, 130);
  assert.ok(result.investments.every(r => r.flows.length === 0 && r.irrPct === null));
  const rows = mapDirectStockDatedRows(result.investments, ["owner"], false, "alphabetical", { from, to });
  assert.notEqual(directStockDatedGroupXirr(rows, true)["all-holdings"].value, null);
  assert.equal(directStockDatedGroupXirr(rows.slice(0, 1), true)["all-holdings"].value, null);
  const pairs = directStockDatedPairReturns(rows);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].value, directStockDatedGroupXirr(rows, true)["all-holdings"].value);
  assert.equal(directStockDatedPairReturns(rows.slice(0, 1)).length, 0);
});

test("unrelated missing evidence does not block an intact pair; a broken pair is excluded as a unit", async () => {
  const result = await buildDatedStockHistory({ from, to, today: to,
    securities: [security("SOURCE"), security("RECEIVING")], value });
  const missing: any = { ...result.investments[0], key: "missing", name: "Missing price",
    periodReturnGroupId: undefined, periodReturnGroupSide: undefined,
    status: "unavailable", reasons: ["Missing price"], irrPct: null };
  const map = (investments: any[]) => mapDirectStockDatedRows(investments, ["owner"], false, "alphabetical", { from, to });
  const rows = map([...result.investments, missing]);
  const partial = directStockDatedGroupXirr(rows, true)["all-holdings"];
  assert.notEqual(partial.value, null);
  assert.equal(partial.includedCount, 2);
  assert.equal(partial.excludedCount, 1);
  assert.equal(directStockDatedPairReturns(rows).length, 1);
  const broken = map([result.investments[0], { ...result.investments[1], status: "unavailable" },
    { ...missing, status: "ok", reasons: [], startValue: 100, endValue: 110 }]);
  const excluded = directStockDatedGroupXirr(broken, true)["all-holdings"];
  assert.equal(excluded.includedCount, 1);
  assert.equal(excluded.excludedCount, 2);
  assert.notEqual(excluded.value, null);
  assert.equal(directStockDatedPairReturns(broken).length, 0);
});

test("missing counterpart and a stale pre-action end price remain blocked", async () => {
  const incomplete = await buildDatedStockHistory({ from, to, today: to, securities: [security("SOURCE")], value });
  assert.equal(incomplete.investments[0].status, "unavailable");
  const stale = await buildDatedStockHistory({ from, to, today: to,
    securities: [security("SOURCE"), security("RECEIVING")],
    value: async (s, quantity, date) => ({
      marketValue: quantity * 10, priceDate: date === to ? "2026-07-01" : date,
      source: "historical_stock_close",
    }),
  });
  assert.ok(stale.investments.every(r => r.status === "unavailable"));
});

test("verified fractional cash enters combined returns once; non-cash allotments never do", async () => {
  const source = security("SOURCE"), receiving = security("RECEIVING");
  receiving.workingHistory.events.push({
    id: "cash", action: "MERGER_CASH", date: "2026-07-28", quantity: 0, amount: 5,
  });
  const result = await buildDatedStockHistory({ from, to, today: to, securities: [source, receiving], value });
  assert.deepEqual(result.investments.flatMap(r => r.flows), [{ date: "2026-07-28", amount: 5 }]);
});

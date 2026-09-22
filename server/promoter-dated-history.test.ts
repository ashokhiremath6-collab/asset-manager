import test from "node:test";
import assert from "node:assert/strict";
import { buildPromoterHistory } from "./promoter-dated-history";
import { connectPromoterBridge } from "./promoter-bridge";
import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
const from = "2026-08-31", to = "2026-09-21", today = "2026-09-22";
const holding = { id: "promoter", name: "Example Ltd", entityId: "owner", entityName: "Owner",
  quantity: 100, avgCost: 8, marketPrice: 11, purchaseValue: 800, currentValue: 1100, irrPct: 12 };
const mark = (id: string, date: string, amount: number) => ({ id, assetId: "promoter",
  assetName: "Example Ltd", entityId: "owner", currency: "INR", valuationDate: date, amount: String(amount) });
const flow = (id: string, type: string, amount: number) => ({ id, assetId: "promoter",
  entityId: "owner", currency: "INR", date: "2026-09-10", amount: String(amount), type });
const base = { from, to, today, holdings: [holding],
  valuations: [mark("open", from, 1000), mark("close", to, 1100)], cashFlows: [] as any[] };
test("uses exact promoter marks and explicit movements", () => {
  const row = buildPromoterHistory({ ...base, cashFlows: [
    flow("in", "CONTRIBUTION", 100), flow("out", "WITHDRAWAL", 50),
    { ...flow("dividend", "DIVIDEND", 90), grossAmount: "100", withholdingTax: "10" },
    flow("tax", "TAX_PAYMENT", 5),
  ] }).investments[0];
  assert.equal(row.status, "ok"); assert.equal(row.invested, 105);
  assert.equal(row.withdrawn, 140); assert.equal(row.gain, 135);
});
test("never substitutes units, prices, register totals or reported XIRR", () => {
  const row = buildPromoterHistory({ ...base, valuations: [] }).investments[0];
  assert.equal(row.status, "unavailable"); assert.equal(row.startValue, null);
  assert.match(row.reasons.join(" "), /units, prices, purchase value, current value, reported XIRR/);
});
test("today reconciles to current value, preserves zero and rejects owner conflicts", () => {
  assert.equal(buildPromoterHistory({ ...base, to: today,
    valuations: [...base.valuations, mark("today", today, 1100)] }).investments[0].status, "ok");
  assert.equal(buildPromoterHistory({ ...base, to: today, holdings: [{ ...holding, currentValue: 0 }],
    valuations: [...base.valuations, mark("today", today, 0)] }).investments[0].status, "ok");
  assert.equal(buildPromoterHistory({ ...base,
    cashFlows: [{ ...flow("wrong", "DIVIDEND", 10), entityId: "other" }] }).investments[0].status, "unavailable");
});
test("corrections resolve and dashboard scope replaces only promoter contribution", () => {
  const history = buildPromoterHistory({ ...base, valuations: [...base.valuations,
    { ...mark("corrected", to, 1150), entryKind: "CORRECTION", supersedesId: "close" }] });
  assert.equal(history.investments[0].endValue, 1150);
  const report: DashboardBridgeInput = { startDate: from, openingDate: from, endDate: to,
    investments: [{ ...history.investments[0], key: "iifl", assetClass: "IIFL" }],
    totals: [], assetClasses: [], warnings: [],
    excludedAssetClasses: [{ assetClass: "PROMOTER", reason: "Legacy" }] };
  connectPromoterBridge(report, history, (_id, name) => name === "Owner");
  connectPromoterBridge(report, history, (_id, name) => name === "Owner");
  assert.equal(report.investments.filter(row => row.assetClass === "PROMOTER").length, 1);
  assert.equal(report.investments.filter(row => row.assetClass === "IIFL").length, 1);
  assert.equal(report.excludedAssetClasses.length, 0);
});
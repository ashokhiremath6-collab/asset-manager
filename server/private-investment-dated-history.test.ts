import test from "node:test";
import assert from "node:assert/strict";
import { buildPrivateInvestmentHistory } from "./private-investment-dated-history";
import { connectPrivateInvestmentBridge } from "./private-investment-bridge";
import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
const from = "2026-08-31", to = "2026-09-21", today = "2026-09-22";
const investment = { id: "pi", entityId: "owner", companyName: "Example Co", currency: "USD",
  amountInvested: 700, investmentDate: "2020-01-01", quantity: 10, avgCost: 70,
  marketPrice: 110, currentValuation: 1100, stakePct: 2, status: "Active", exitAmount: null,
  moic: 1.57, irr: 12 };
const mark = (id: string, date: string, amount: number) => ({ id, assetId: "pi",
  assetName: "Example Co", entityId: "owner", currency: "USD", valuationDate: date, amount: String(amount) });
const flow = (id: string, type: string, amount: number) => ({ id, assetId: "pi",
  entityId: "owner", currency: "USD", date: "2026-09-10", amount: String(amount), type });
const base = { from, to, today, investments: [investment],
  ownerNames: new Map([["owner", "Owner"]]),
  valuations: [mark("open", from, 1000), mark("close", to, 1100)], cashFlows: [] as any[] };
test("uses native-currency exact marks and explicit private-investment movements", () => {
  const row = buildPrivateInvestmentHistory({ ...base, cashFlows: [
    flow("in", "CONTRIBUTION", 100), flow("out", "CAPITAL_DISTRIBUTION", 50),
    { ...flow("income", "DIVIDEND", 90), grossAmount: "100", withholdingTax: "10" },
    flow("tax", "TAX_PAYMENT", 5),
  ] }).investments[0];
  assert.equal(row.status, "ok"); assert.equal(row.currency, "USD");
  assert.equal(row.invested, 105); assert.equal(row.withdrawn, 140); assert.equal(row.gain, 135);
});
test("does not infer history from register pricing, status, exits, MOIC or IRR", () => {
  const row = buildPrivateInvestmentHistory({ ...base, valuations: [] }).investments[0];
  assert.equal(row.status, "unavailable"); assert.equal(row.startValue, null);
  assert.equal(row.invested, 0); assert.equal(row.withdrawn, 0);
});
test("bridge-only carries prior marks across intermediate flows but not before the first mark", () => {
  const row = buildPrivateInvestmentHistory({ ...base, to: "2026-09-15", bridgeAsOf: true }).investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.endValue, 1000);
  assert.equal(row.endValuationDate, from);
  assert.equal(row.valuationEstimated, true);
  assert.equal(row.gain, null);
  assert.equal(row.irrPct, null);
  assert.equal(buildPrivateInvestmentHistory({ ...base, from: "2026-08-01", to: "2026-09-15",
    bridgeAsOf: true }).investments[0].startValue, null);
  assert.equal(buildPrivateInvestmentHistory({ ...base, to: "2026-09-15" }).investments[0].status, "unavailable");
  const moved = buildPrivateInvestmentHistory({ ...base, to: "2026-09-15", bridgeAsOf: true,
    cashFlows: [flow("movement", "CONTRIBUTION", 10)] }).investments[0];
  assert.equal(moved.status, "ok");
  assert.equal(moved.endValue, 1000);
  assert.equal(moved.irrPct, null);
});
test("today requires an active matching current valuation and preserves zero", () => {
  assert.equal(buildPrivateInvestmentHistory({ ...base, to: today,
    valuations: [...base.valuations, mark("today", today, 1100)] }).investments[0].status, "ok");
  assert.equal(buildPrivateInvestmentHistory({ ...base, to: today,
    investments: [{ ...investment, status: "Exited", exitAmount: 1000, currentValuation: 0 }],
    valuations: [...base.valuations, mark("today", today, 0)] }).investments[0].status, "unavailable");
  assert.equal(buildPrivateInvestmentHistory({ ...base, to: today,
    investments: [{ ...investment, currentValuation: 0 }],
    valuations: [...base.valuations, mark("today", today, 0)] }).investments[0].status, "ok");
});
test("corrections resolve while owner, currency and tax conflicts fail closed", () => {
  assert.equal(buildPrivateInvestmentHistory({ ...base, valuations: [...base.valuations,
    { ...mark("new", to, 1150), supersedesId: "close", entryKind: "CORRECTION" }] }).investments[0].endValue, 1150);
  for (const cashFlows of [
    [{ ...flow("x", "DIVIDEND", 10), currency: "INR" }],
    [{ ...flow("x", "DIVIDEND", 10), entityId: "other" }],
    [{ ...flow("x", "DIVIDEND", 10), grossAmount: "20", withholdingTax: "5" }],
  ]) assert.equal(buildPrivateInvestmentHistory({ ...base, cashFlows }).investments[0].status, "unavailable");
});
test("dashboard bridge scopes and replaces private investments", () => {
  const history = buildPrivateInvestmentHistory({ ...base, investments: [
    investment, { ...investment, id: "other", entityId: "other" }] });
  const report: DashboardBridgeInput = { startDate: from, openingDate: from, endDate: to,
    investments: [], totals: [], assetClasses: [], warnings: [],
    excludedAssetClasses: [{ assetClass: "PRIVATE_INVESTMENT", reason: "Legacy" }] };
  connectPrivateInvestmentBridge(report, history, id => id === "owner");
  connectPrivateInvestmentBridge(report, history, id => id === "owner");
  assert.equal(report.investments.length, 1); assert.equal(report.totals[0].currency, "USD");
  assert.equal(report.excludedAssetClasses.length, 0);
  assert.throws(() => connectPrivateInvestmentBridge({ ...report, endDate: today }, history, () => true), /boundaries/);
});
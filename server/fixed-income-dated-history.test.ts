import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildFixedIncomeHistory } from "./fixed-income-dated-history";
import { connectFixedIncomeBridge } from "./fixed-income-bridge";
import type { DashboardBridgeInput } from "@shared/dashboard-bridge";

const from = "2026-08-31", to = "2026-09-21", today = "2026-09-22";
const holding = { id: "bond", entityId: "a", instrumentName: "Test Bond", currentValue: 850,
  purchasePrice: 1000, quantity: 1, faceValuePerUnit: 1000, couponRate: "8%", maturityDate: to };
const mark = (id: string, date: string, amount: number) => ({
  id, assetId: "bond", entityId: "a", currency: "INR", valuationDate: date, amount: String(amount),
});
const flow = (id: string, type: string, amount: number) => ({
  id, assetId: "bond", entityId: "a", currency: "INR", date: "2026-09-10", amount: String(amount), type,
});
const base = { from, to, today, holdings: [holding], ownerNames: new Map([["a", "Owner A"]]),
  valuations: [mark("open", from, 1000), mark("close", to, 850)], cashFlows: [] as any[] };
test("exact marks, net coupons, principal repayments and separate tax reconcile without counting withholding twice", () => {
  const r = buildFixedIncomeHistory({ ...base, cashFlows: [
    { ...flow("coupon", "INTEREST", 90), grossAmount: "100", withholdingTax: "10" },
    flow("repayment", "PRINCIPAL_REPAYMENT", 200), flow("tax", "TAX_PAYMENT", 5),
  ] });
  const row = r.investments[0];
  assert.equal(row.status, "ok"); assert.equal(row.gain, 135);
  assert.equal(row.withdrawn, 290); assert.equal(row.invested, 5);
  assert.equal(row.grossIncome, 100); assert.equal(row.withholdingTax, 10);
  assert.equal(row.netIncome, 90); assert.equal(row.principalRepaid, 200);
});
test("no inferred prices, accrued interest, inception zero or maturity proceeds; explicit zero is valid", () => {
  const absent = buildFixedIncomeHistory({ ...base, valuations: [] });
  assert.equal(absent.investments[0].status, "unavailable");
  assert.equal(absent.investments[0].startValue, null);
  assert.equal(absent.investments[0].endValue, null);
  assert.equal(absent.totals[0].investmentCount, 0);
  const zero = buildFixedIncomeHistory({ ...base, valuations: [base.valuations[0], mark("exit", to, 0)],
    cashFlows: [flow("principal", "PRINCIPAL_REPAYMENT", 1000)] });
  assert.equal(zero.investments[0].status, "ok"); assert.equal(zero.investments[0].gain, 0);
  assert.match(zero.basis, /Coupon schedule completeness is not verified/);
});
test("bridge-only carries prior marks as of each boundary despite intermediate flows", () => {
  const bridge = buildFixedIncomeHistory({ ...base, from: from, to: "2026-09-15", bridgeAsOf: true });
  const row = bridge.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 1000);
  assert.equal(row.endValue, 1000);
  assert.equal(row.startValuationDate, from);
  assert.equal(row.endValuationDate, from);
  assert.equal(row.valuationEstimated, true);
  assert.equal(row.gain, null);
  assert.equal(row.irrPct, null);
  assert.equal(buildFixedIncomeHistory({ ...base, from: "2026-08-01", to: "2026-09-15",
    bridgeAsOf: true }).investments[0].startValue, null);
  assert.equal(buildFixedIncomeHistory({ ...base, to: "2026-09-15" }).investments[0].status, "unavailable");
  const moved = buildFixedIncomeHistory({ ...base, to: "2026-09-15", bridgeAsOf: true,
    cashFlows: [flow("movement", "INTEREST", 10)] }).investments[0];
  assert.equal(moved.status, "ok");
  assert.equal(moved.endValue, 1000);
  assert.equal(moved.irrPct, null);
  const current = buildFixedIncomeHistory({ ...base, to: today, bridgeAsOf: true,
    valuations: [base.valuations[0]] }).investments[0];
  assert.equal(current.endValue, 850);
  assert.equal(current.endValuationSource, "current");
});
test("corrections and reversals resolve before amounts and marks; conflicting same-day marks are excluded", () => {
  const original = flow("old", "INTEREST", 20);
  const r = buildFixedIncomeHistory({ ...base, cashFlows: [
    original, { ...original, id: "correct", supersedesId: "old", entryKind: "CORRECTION", amount: "30" },
    { ...flow("reverse", "INTEREST", 30), supersedesId: "correct", entryKind: "REVERSAL" },
  ], valuations: [...base.valuations, { ...mark("fixed", to, 900), supersedesId: "close", entryKind: "CORRECTION" }] });
  assert.equal(r.investments[0].netIncome, 0); assert.equal(r.investments[0].endValue, 900);
  const conflict = buildFixedIncomeHistory({ ...base, valuations: [...base.valuations, mark("duplicate", to, 900)] });
  assert.equal(conflict.investments[0].status, "unavailable");
  assert.match(conflict.investments[0].reasons.join(" "), /Conflicting/);
});
test("current comparisons require exact dated marks and register parity; removed history stays visible", () => {
  const noCurrentMark = buildFixedIncomeHistory({ ...base, to: today });
  assert.equal(noCurrentMark.investments[0].endValue, null);
  const mismatch = buildFixedIncomeHistory({ ...base, to: today, valuations: [...base.valuations, mark("today", today, 999)] });
  assert.equal(mismatch.investments[0].status, "unavailable");
  const match = buildFixedIncomeHistory({ ...base, to: today, valuations: [...base.valuations, mark("today", today, 850)] });
  assert.equal(match.investments[0].status, "ok");
  const removed = buildFixedIncomeHistory({ ...base, holdings: [] });
  assert.equal(removed.investments.length, 1);
  assert.equal(removed.investments[0].status, "ok"); // two retained exact historical observations
  const tradeOnly = buildFixedIncomeHistory({ ...base, holdings: [], valuations: [], transactions: [
    { id: "trade", name: "Missing Bond", appliedHoldingId: "gone", entityId: "a" },
  ] });
  assert.equal(tradeOnly.investments.length, 1); assert.equal(tradeOnly.investments[0].status, "unavailable");
});
test("owner/currency/tax conflicts and overlapping trade evidence cannot silently enter totals", () => {
  for (const cashFlows of [
    [{ ...flow("bad", "INTEREST", 10), currency: "USD" }],
    [{ ...flow("bad", "INTEREST", 10), entityId: "other" }],
    [{ ...flow("bad", "INTEREST", 10), grossAmount: "20", withholdingTax: "5" }],
    [{ ...flow("bad", "INTEREST", 10), date: "2026-02-30" }],
  ]) assert.equal(buildFixedIncomeHistory({ ...base, cashFlows }).investments[0].status, "unavailable");
  const overlap = buildFixedIncomeHistory({ ...base, transactions: [{ appliedHoldingId: "bond" }] });
  assert.equal(overlap.investments[0].status, "unavailable");
  const unknownTax = buildFixedIncomeHistory({ ...base, cashFlows: [flow("income", "INTEREST", 10)] });
  assert.equal(unknownTax.investments[0].grossIncome, null);
  assert.equal(unknownTax.investments[0].netIncome, 10);
});
test("end-of-day boundaries and scoped bridge match; replacing a contribution never doubles it", () => {
  const history = buildFixedIncomeHistory({ ...base, holdings: [
    holding, { ...holding, id: "other", entityId: "b" }, { ...holding, id: "gap" },
  ], cashFlows: [{ ...flow("opening", "INTEREST", 100), date: from }, { ...flow("end", "INTEREST", 20), date: to }] });
  assert.equal(history.investments[0].netIncome, 20);
  const report: DashboardBridgeInput = { startDate: from, openingDate: from, endDate: to,
    investments: [], totals: [], assetClasses: [], warnings: [], excludedAssetClasses: [{ assetClass: "FIXED_INCOME", reason: "Legacy" }] };
  for (let i = 0; i < 2; i++) connectFixedIncomeBridge(report, history, id => id === "a");
  assert.equal(report.investments.length, 2); assert.equal(report.totals[0].endValue, 850);
  assert.equal(report.totals[0].excludedCount, 1);
  assert.equal(report.totals[0].gain, -130); assert.equal(report.excludedAssetClasses.length, 0);
  assert.throws(() => connectFixedIncomeBridge({ ...report, endDate: today }, history, () => true), /boundaries/);
  const routes = readFileSync("server/routes.ts", "utf8");
  assert.equal((routes.match(/await loadFixedIncomeHistory\(/g) || []).length, 2);
  assert.ok(routes.indexOf('app.get("/api/fixed-income/history"') < routes.indexOf('app.get("/api/fixed-income/:id"'));
});
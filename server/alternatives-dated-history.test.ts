import test from "node:test";
import assert from "node:assert/strict";
import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
import { buildAlternativesHistory } from "./alternatives-dated-history";
import { connectAlternativesBridge } from "./alternatives-bridge";

const from = "2026-08-31";
const to = "2026-09-21";
const portfolio = {
  id: "alternative",
  name: "Test Alternative",
  type: "ALTERNATIVES",
  entityId: "owner",
  currency: "INR",
  acquisitionCost: 1000,
};
const snapshot = (id: string, date: string, value: number) => ({
  id, portfolioId: portfolio.id, asOfDate: date, totalValue: value, createdAt: new Date(),
});
const flow = (id: string, type: string, amount: number) => ({
  id, portfolioId: portfolio.id, tenantId: "tenant", entityId: "owner", currency: "INR",
  date: "2026-09-10", amount, type, entryKind: "ORIGINAL",
});
const base = {
  from,
  to,
  today: "2026-09-22",
  portfolios: [portfolio],
  snapshots: [snapshot("opening", from, 1000), snapshot("closing", to, 1150)],
  cashFlows: [] as any[],
  ownerNames: new Map([["owner", "Owner"]]),
};

test("builds Alternatives bridge history from exact snapshots and native cash flows", () => {
  const history = buildAlternativesHistory({
    ...base,
    cashFlows: [
      flow("investment", "CONTRIBUTION", 100),
      flow("repayment", "PRINCIPAL_REPAYMENT", 40),
      { ...flow("income", "INTEREST", 45), grossAmount: 50, withholdingTax: 5 },
      flow("tax", "TAX_PAYMENT", 5),
    ],
  });
  const row = history.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.invested, 105);
  assert.equal(row.withdrawn, 85);
  assert.equal(row.gain, 130);
  assert.equal(row.grossIncome, 50);
  assert.equal(row.withholdingTax, 5);
});

test("does not substitute acquisition cost or latest value for missing boundary evidence", () => {
  const history = buildAlternativesHistory({ ...base, snapshots: [snapshot("closing", to, 1150)] });
  assert.equal(history.investments[0].status, "unavailable");
  assert.equal(history.investments[0].startValue, null);
  assert.equal(history.totals[0].investmentCount, 0);
});
test("bridge-only carries the latest snapshot through intermediate cash flows", () => {
  const row = buildAlternativesHistory({ ...base, to: "2026-09-15", bridgeAsOf: true }).investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.endValue, 1000);
  assert.equal(row.endValuationDate, from);
  assert.equal(row.valuationEstimated, true);
  assert.equal(row.gain, null);
  assert.equal(row.irrPct, null);
  assert.equal(buildAlternativesHistory({ ...base, from: "2026-08-01", to: "2026-09-15",
    bridgeAsOf: true }).investments[0].startValue, null);
  assert.equal(buildAlternativesHistory({ ...base, to: "2026-09-15" }).investments[0].status, "unavailable");
  const moved = buildAlternativesHistory({ ...base, to: "2026-09-15", bridgeAsOf: true,
    cashFlows: [flow("movement", "CONTRIBUTION", 10)] }).investments[0];
  assert.equal(moved.status, "ok");
  assert.equal(moved.endValue, 1000);
  assert.equal(moved.irrPct, null);
});

test("resolves cash-flow correction chains and rejects conflicting snapshot totals", () => {
  const corrected = buildAlternativesHistory({
    ...base,
    cashFlows: [
      flow("original", "INTEREST", 10),
      { ...flow("correction", "INTEREST", 20), entryKind: "CORRECTION", supersedesId: "original" },
    ],
  });
  assert.equal(corrected.investments[0].withdrawn, 20);
  const conflicted = buildAlternativesHistory({
    ...base,
    snapshots: [...base.snapshots, snapshot("conflict", to, 1200)],
  });
  assert.equal(conflicted.investments[0].status, "unavailable");
  assert.match(conflicted.investments[0].reasons.join(" "), /Conflicting/);
});

test("owner-scoped connector replaces legacy Alternatives rows idempotently", () => {
  const history = buildAlternativesHistory({
    ...base,
    portfolios: [portfolio, { ...portfolio, id: "other", entityId: "other", name: "Other" }],
    snapshots: [
      ...base.snapshots,
      { ...snapshot("other-opening", from, 500), portfolioId: "other" },
      { ...snapshot("other-closing", to, 550), portfolioId: "other" },
    ],
  });
  const report: DashboardBridgeInput = {
    startDate: from, openingDate: from, endDate: to,
    investments: [], totals: [], assetClasses: [], warnings: [],
    excludedAssetClasses: [{ assetClass: "ALTERNATIVES", reason: "Legacy" }],
  };
  for (let i = 0; i < 2; i++) connectAlternativesBridge(report, history, id => id === "owner");
  assert.equal(report.investments.length, 1);
  assert.equal(report.assetClasses[0].assetClass, "ALTERNATIVES");
  assert.equal(report.totals[0].endValue, 1150);
  assert.equal(report.excludedAssetClasses.length, 0);
  assert.throws(() => connectAlternativesBridge({ ...report, endDate: "2026-09-22" },
    history, () => true), /boundaries/);
});

test("Dashboard-only fallback covers InvITs but never bypasses invalid/conflicting evidence", () => {
  const input = { ...base, from: "2026-03-31", bridgeAsOf: true,
    portfolios: [{ ...portfolio, name: "Fixture InvIT" }],
    snapshots: [snapshot("latest", to, 1150)] };
  assert.equal(buildAlternativesHistory(input).investments[0].registerEstimate, undefined);
  const approximate = buildAlternativesHistory({ ...input, allowRegisterEstimates: true }).investments[0];
  assert.equal(approximate.startValue, null);
  assert.equal(approximate.registerEstimate?.amount, 1150);
  for (const changes of [
    { snapshots: [...input.snapshots, snapshot("conflict", to, 1200)] },
    { cashFlows: [{ ...flow("wrong-owner", "INTEREST", 10), entityId: "other" }] },
    { cashFlows: [{ ...flow("wrong-currency", "INTEREST", 10), currency: "USD" }] },
    { snapshots: [snapshot("negative", to, -1)] },
  ]) assert.equal(buildAlternativesHistory({ ...input, ...changes,
    allowRegisterEstimates: true }).investments[0].registerEstimate, undefined);
});
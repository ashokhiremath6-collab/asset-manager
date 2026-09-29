import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildInsuranceInvestmentHistory } from "./insurance-investment-dated-history";
import { connectInsuranceInvestmentBridge } from "./insurance-investment-bridge";
import type { DashboardBridgeInput } from "@shared/dashboard-bridge";

const from = "2026-08-31";
const to = "2026-09-21";
const today = "2026-09-22";
const policy = {
  id: "policy",
  entityId: "owner",
  policyName: "Investment Plan",
  purpose: "INVESTMENT",
  premiumAmount: 50,
  premiumFrequency: "Monthly",
  sumAssured: 5000,
  units: 10,
  nav: 110,
  fundValue: 1100,
  currentValue: 1050,
  status: "Active",
  startDate: "2020-01-01",
  maturityDate: "2030-01-01",
  archivedAt: null,
};
const mark = (id: string, date: string, amount: number, assetId = "policy") => ({
  id, assetId, assetName: "Investment Plan", entityId: "owner", currency: "INR",
  valuationDate: date, amount: String(amount),
});
const flow = (id: string, type: string, amount: number) => ({
  id, assetId: "policy", entityId: "owner", currency: "INR",
  date: "2026-09-10", amount: String(amount), type,
});
const base = {
  from, to, today, policies: [policy],
  ownerNames: new Map([["owner", "Owner"]]),
  valuations: [mark("opening", from, 1000), mark("closing", to, 1100)],
  cashFlows: [] as any[],
};

test("uses exact investment-policy marks and explicit movements once", () => {
  const history = buildInsuranceInvestmentHistory({
    ...base,
    cashFlows: [
      flow("premium", "CONTRIBUTION", 100),
      flow("benefit", "CAPITAL_DISTRIBUTION", 50),
      { ...flow("income", "DIVIDEND", 90), grossAmount: "100", withholdingTax: "10" },
      flow("tax", "TAX_PAYMENT", 5),
    ],
  });
  const row = history.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.currentValue, 1100);
  assert.equal(row.invested, 105);
  assert.equal(row.withdrawn, 140);
  assert.equal(row.gain, 135);
  assert.equal(row.grossIncome, 100);
  assert.equal(row.withholdingTax, 10);
});

test("excludes protection and never infers premiums, benefits or values from register metadata", () => {
  const protection = { ...policy, id: "cover", purpose: "PROTECTION", fundValue: 5000 };
  const history = buildInsuranceInvestmentHistory({
    ...base,
    policies: [policy, protection],
    valuations: [],
  });
  assert.equal(history.investments.length, 1);
  const row = history.investments[0];
  assert.equal(row.status, "unavailable");
  assert.equal(row.startValue, null);
  assert.equal(row.invested, 0);
  assert.equal(row.withdrawn, 0);
  assert.match(history.basis, /Protection cover is excluded/);
});
test("bridge-only carries dated policy marks, preserving actual dates and rejecting intervening cash flows", () => {
  const row = buildInsuranceInvestmentHistory({ ...base, to: "2026-09-15", bridgeAsOf: true }).investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.endValue, 1000);
  assert.equal(row.endValuationDate, from);
  assert.equal(row.valuationEstimated, true);
  assert.equal(row.gain, null);
  assert.equal(row.irrPct, null);
  assert.equal(buildInsuranceInvestmentHistory({ ...base, from: "2026-08-01", to: "2026-09-15",
    bridgeAsOf: true }).investments[0].startValue, null);
  assert.equal(buildInsuranceInvestmentHistory({ ...base, to: "2026-09-15" }).investments[0].status, "unavailable");
  const moved = buildInsuranceInvestmentHistory({ ...base, to: "2026-09-15", bridgeAsOf: true,
    cashFlows: [flow("movement", "CONTRIBUTION", 10)] }).investments[0];
  assert.equal(moved.status, "unavailable");
  assert.equal(moved.endValue, null);
});

test("current parity uses fund value and archival, maturity or removal never proves zero", () => {
  const current = buildInsuranceInvestmentHistory({
    ...base, to: today, valuations: [...base.valuations, mark("today", today, 1100)],
  });
  assert.equal(current.investments[0].status, "ok");
  const archived = buildInsuranceInvestmentHistory({
    ...base,
    to: today,
    policies: [{ ...policy, archivedAt: new Date("2026-09-01") }],
    valuations: [...base.valuations, mark("today", today, 0)],
  });
  assert.equal(archived.investments[0].status, "unavailable");
  const removed = buildInsuranceInvestmentHistory({
    ...base, to: today, policies: [], valuations: [mark("today", today, 0)],
  });
  assert.equal(removed.investments[0].status, "unavailable");
});

test("corrections resolve and owner, currency and tax conflicts fail closed", () => {
  const corrected = buildInsuranceInvestmentHistory({
    ...base,
    valuations: [
      ...base.valuations,
      { ...mark("corrected", to, 1150), supersedesId: "closing", entryKind: "CORRECTION" },
    ],
  });
  assert.equal(corrected.investments[0].endValue, 1150);
  for (const cashFlows of [
    [{ ...flow("bad", "DIVIDEND", 10), currency: "USD" }],
    [{ ...flow("bad", "DIVIDEND", 10), entityId: "other" }],
    [{ ...flow("bad", "DIVIDEND", 10), grossAmount: "20", withholdingTax: "5" }],
  ]) {
    assert.equal(buildInsuranceInvestmentHistory({ ...base, cashFlows }).investments[0].status, "unavailable");
  }
});

test("owner-scoped dashboard bridge replaces legacy insurance once with identical boundaries", () => {
  const history = buildInsuranceInvestmentHistory({
    ...base,
    policies: [policy, { ...policy, id: "other", entityId: "other" }],
  });
  const report: DashboardBridgeInput = {
    startDate: from, openingDate: from, endDate: to,
    investments: [], totals: [], assetClasses: [], warnings: [],
    excludedAssetClasses: [{ assetClass: "INSURANCE_INVESTMENT", reason: "Legacy" }],
  };
  for (let i = 0; i < 2; i++) connectInsuranceInvestmentBridge(report, history, id => id === "owner");
  assert.equal(report.investments.length, 1);
  assert.equal(report.totals[0].endValue, 1100);
  assert.equal(report.excludedAssetClasses.length, 0);
  assert.throws(() => connectInsuranceInvestmentBridge(
    { ...report, endDate: today }, history, () => true), /boundaries/);
  const routes = readFileSync("server/routes.ts", "utf8");
  assert.equal((routes.match(/await loadInsuranceInvestmentHistory\(/g) || []).length, 2);
  assert.ok(routes.indexOf('app.get("/api/insurance-policies/investment-history"') <
    routes.indexOf('app.get("/api/insurance-policies/:id"'));
});
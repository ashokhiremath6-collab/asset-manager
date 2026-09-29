import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildRealEstateHistory } from "./real-estate-dated-history";
import { connectRealEstateBridge } from "./real-estate-bridge";
import type { DashboardBridgeInput } from "@shared/dashboard-bridge";

const from = "2026-08-31";
const to = "2026-09-21";
const today = "2026-09-22";
const property = {
  id: "home",
  entityId: "owner",
  propertyName: "Example Property",
  purchasePrice: 700,
  purchaseDate: "2020-01-01",
  currentValue: 1100,
  rentalIncome: 10,
  loanOutstanding: 300,
  status: "Owned",
};
const mark = (id: string, date: string, amount: number) => ({
  id,
  assetId: "home",
  assetName: "Example Property",
  entityId: "owner",
  currency: "INR",
  valuationDate: date,
  amount: String(amount),
});
const flow = (id: string, type: string, amount: number) => ({
  id,
  assetId: "home",
  entityId: "owner",
  currency: "INR",
  date: "2026-09-10",
  amount: String(amount),
  type,
});
const improvement = (id: string, amount: number) => ({
  id,
  propertyId: "home",
  entityId: "owner",
  currency: "INR",
  improvementDate: "2026-09-12",
  amount,
});
const base = {
  from,
  to,
  today,
  properties: [property],
  ownerNames: new Map([["owner", "Owner"]]),
  valuations: [mark("opening", from, 1000), mark("closing", to, 1100)],
  cashFlows: [] as any[],
  improvements: [] as any[],
};

test("uses exact marks, explicit property flows and retained capital improvements once", () => {
  const history = buildRealEstateHistory({
    ...base,
    cashFlows: [
      flow("buy", "CONTRIBUTION", 100),
      flow("sale", "CAPITAL_DISTRIBUTION", 50),
      { ...flow("rent", "INTEREST", 90), grossAmount: "100", withholdingTax: "10" },
      flow("tax", "TAX_PAYMENT", 5),
    ],
    improvements: [improvement("roof", 25)],
  });
  const row = history.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.invested, 130);
  assert.equal(row.withdrawn, 140);
  assert.equal(row.gain, 110);
  assert.equal(row.acquisitions, 100);
  assert.equal(row.capitalImprovements, 25);
  assert.equal(row.capitalReturned, 50);
  assert.equal(row.netIncome, 90);
  assert.equal(row.grossIncome, 100);
  assert.equal(row.withholdingTax, 10);
});

test("never infers values or cash flows from purchase, rent, loan, status or timestamps", () => {
  const history = buildRealEstateHistory({ ...base, valuations: [] });
  const row = history.investments[0];
  assert.equal(row.status, "unavailable");
  assert.equal(row.startValue, null);
  assert.equal(row.endValue, null);
  assert.equal(row.invested, 0);
  assert.equal(row.withdrawn, 0);
  assert.match(history.basis, /monthly rent, loan balance, status and edit timestamps/);
});
test("bridge-only carries the latest property mark until the next statement", () => {
  const row = buildRealEstateHistory({ ...base, to: "2026-09-15", bridgeAsOf: true }).investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.endValue, 1000);
  assert.equal(row.endValuationDate, from);
  assert.equal(row.valuationEstimated, true);
  assert.equal(row.gain, null);
  assert.equal(row.irrPct, null);
  assert.equal(buildRealEstateHistory({ ...base, from: "2026-08-01", to: "2026-09-15",
    bridgeAsOf: true }).investments[0].startValue, null);
  assert.equal(buildRealEstateHistory({ ...base, to: "2026-09-15" }).investments[0].status, "unavailable");
  const moved = buildRealEstateHistory({ ...base, to: "2026-09-15", bridgeAsOf: true,
    improvements: [improvement("movement", 10)] }).investments[0];
  assert.equal(moved.status, "ok");
  assert.equal(moved.endValue, 1000);
  assert.equal(moved.irrPct, null);
});

test("corrections, removed-property evidence and today's register parity are enforced", () => {
  const corrected = buildRealEstateHistory({
    ...base,
    valuations: [
      ...base.valuations,
      { ...mark("corrected", to, 1150), supersedesId: "closing", entryKind: "CORRECTION" },
    ],
    improvements: [
      improvement("old", 20),
      { ...improvement("new", 30), supersedesId: "old", entryKind: "CORRECTION" },
    ],
  });
  assert.equal(corrected.investments[0].endValue, 1150);
  assert.equal(corrected.investments[0].capitalImprovements, 30);
  assert.equal(buildRealEstateHistory({ ...base, properties: [] }).investments[0].status, "ok");
  const mismatch = buildRealEstateHistory({
    ...base,
    to: today,
    valuations: [...base.valuations, mark("today", today, 999)],
  });
  assert.equal(mismatch.investments[0].status, "unavailable");
});

test("owner, currency, tax and improvement conflicts fail closed", () => {
  for (const change of [
    { cashFlows: [{ ...flow("bad", "INTEREST", 10), currency: "USD" }] },
    { cashFlows: [{ ...flow("bad", "INTEREST", 10), entityId: "other" }] },
    { cashFlows: [{ ...flow("bad", "INTEREST", 10), grossAmount: "20", withholdingTax: "5" }] },
    { improvements: [{ ...improvement("bad", 10), entityId: "other" }] },
  ]) {
    assert.equal(buildRealEstateHistory({ ...base, ...change }).investments[0].status, "unavailable");
  }
});

test("owner-scoped dashboard bridge replaces legacy real estate once with identical boundaries", () => {
  const history = buildRealEstateHistory({
    ...base,
    properties: [property, { ...property, id: "other", entityId: "other" }],
  });
  const report: DashboardBridgeInput = {
    startDate: from,
    openingDate: from,
    endDate: to,
    investments: [],
    totals: [],
    assetClasses: [],
    warnings: [],
    excludedAssetClasses: [{ assetClass: "REAL_ESTATE", reason: "Legacy" }],
  };
  for (let i = 0; i < 2; i++) connectRealEstateBridge(report, history, id => id === "owner");
  assert.equal(report.investments.length, 1);
  assert.equal(report.totals[0].endValue, 1100);
  assert.equal(report.excludedAssetClasses.length, 0);
  assert.throws(() =>
    connectRealEstateBridge({ ...report, endDate: today }, history, () => true), /boundaries/);
  const routes = readFileSync("server/routes.ts", "utf8");
  assert.equal((routes.match(/await loadRealEstateHistory\(/g) || []).length, 2);
  assert.ok(routes.indexOf('app.get("/api/real-estate/history"') <
    routes.indexOf('app.get("/api/real-estate/:id"'));
});
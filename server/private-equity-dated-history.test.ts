import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildPrivateEquityHistory } from "./private-equity-dated-history";
import { connectPrivateEquityBridge } from "./private-equity-bridge";
import type { DashboardBridgeInput } from "@shared/dashboard-bridge";

const from = "2026-08-31";
const to = "2026-09-21";
const today = "2026-09-22";
const fund = {
  id: "fund",
  entityId: "owner",
  fundName: "Test PE Fund",
  currency: "USD",
  nav: 900,
  committedCapital: 5000,
  calledCapital: 2000,
  distributions: 700,
  tvpi: 1.2,
  irr: 18,
};
const mark = (id: string, date: string, amount: number) => ({
  id,
  assetId: "fund",
  assetName: "Test PE Fund",
  entityId: "owner",
  currency: "USD",
  valuationDate: date,
  amount: String(amount),
});
const flow = (id: string, type: string, amount: number) => ({
  id,
  assetId: "fund",
  entityId: "owner",
  currency: "USD",
  date: "2026-09-10",
  amount: String(amount),
  type,
});
const base = {
  from,
  to,
  today,
  funds: [fund],
  ownerNames: new Map([["owner", "Owner"]]),
  valuations: [mark("opening", from, 1000), mark("closing", to, 900)],
  cashFlows: [] as any[],
};

test("uses exact marks and explicit PE movements without deriving from cumulative register fields", () => {
  const history = buildPrivateEquityHistory({
    ...base,
    cashFlows: [
      flow("call", "CONTRIBUTION", 200),
      flow("capital", "CAPITAL_DISTRIBUTION", 120),
      { ...flow("income", "DIVIDEND", 90), grossAmount: "100", withholdingTax: "10" },
      flow("tax", "TAX_PAYMENT", 5),
    ],
  });
  const row = history.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.invested, 205);
  assert.equal(row.withdrawn, 210);
  assert.equal(row.gain, -95);
  assert.equal(row.contributions, 200);
  assert.equal(row.capitalReturned, 120);
  assert.equal(row.netIncome, 90);
  assert.equal(row.grossIncome, 100);
  assert.equal(row.withholdingTax, 10);
  assert.match(history.basis, /cumulative distributions/);
});

test("never substitutes commitment, calls, distributions, TVPI or reported XIRR for dated evidence", () => {
  const history = buildPrivateEquityHistory({ ...base, valuations: [] });
  const row = history.investments[0];
  assert.equal(row.status, "unavailable");
  assert.equal(row.startValue, null);
  assert.equal(row.endValue, null);
  assert.equal(history.totals[0].investmentCount, 0);
});
test("bridge-only carries on-or-before marks across intermediate flows but not before the first mark", () => {
  const row = buildPrivateEquityHistory({ ...base, to: "2026-09-15", bridgeAsOf: true }).investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.endValue, 1000);
  assert.equal(row.endValuationDate, from);
  assert.equal(row.valuationEstimated, true);
  assert.equal(row.gain, null);
  assert.equal(row.irrPct, null);
  assert.equal(buildPrivateEquityHistory({ ...base, from: "2026-08-01", to: "2026-09-15",
    bridgeAsOf: true }).investments[0].startValue, null);
  assert.equal(buildPrivateEquityHistory({ ...base, to: "2026-09-15" }).investments[0].status, "unavailable");
  const moved = buildPrivateEquityHistory({ ...base, to: "2026-09-15", bridgeAsOf: true,
    cashFlows: [flow("movement", "CONTRIBUTION", 10)] }).investments[0];
  assert.equal(moved.status, "ok");
  assert.equal(moved.endValue, 1000);
  assert.equal(moved.irrPct, null);
});

test("keeps native currencies separate and requires today's mark to match current NAV", () => {
  const eur = { ...fund, id: "eur", currency: "EUR", fundName: "EUR Fund" };
  const history = buildPrivateEquityHistory({
    ...base,
    funds: [fund, eur],
    valuations: [
      ...base.valuations,
      { ...mark("eur-open", from, 100), assetId: "eur", currency: "EUR" },
      { ...mark("eur-close", to, 110), assetId: "eur", currency: "EUR" },
    ],
  });
  assert.deepEqual(history.totals.map(row => row.currency).sort(), ["EUR", "USD"]);
  const mismatch = buildPrivateEquityHistory({
    ...base,
    to: today,
    valuations: [...base.valuations, mark("today", today, 999)],
  });
  assert.equal(mismatch.investments[0].status, "unavailable");
});

test("resolves corrections and retained removed-fund evidence while rejecting owner, currency and tax conflicts", () => {
  const corrected = buildPrivateEquityHistory({
    ...base,
    valuations: [
      ...base.valuations,
      { ...mark("corrected", to, 950), supersedesId: "closing", entryKind: "CORRECTION" },
    ],
  });
  assert.equal(corrected.investments[0].endValue, 950);
  assert.equal(buildPrivateEquityHistory({ ...base, funds: [] }).investments[0].status, "ok");
  for (const cashFlows of [
    [{ ...flow("bad", "DIVIDEND", 10), currency: "INR" }],
    [{ ...flow("bad", "DIVIDEND", 10), entityId: "other" }],
    [{ ...flow("bad", "DIVIDEND", 10), grossAmount: "20", withholdingTax: "5" }],
  ]) {
    assert.equal(buildPrivateEquityHistory({ ...base, cashFlows }).investments[0].status, "unavailable");
  }
});

test("owner-scoped dashboard bridge replaces legacy PE once and uses identical boundaries", () => {
  const history = buildPrivateEquityHistory({
    ...base,
    funds: [fund, { ...fund, id: "other", entityId: "other" }],
  });
  const report: DashboardBridgeInput = {
    startDate: from,
    openingDate: from,
    endDate: to,
    investments: [],
    totals: [],
    assetClasses: [],
    warnings: [],
    excludedAssetClasses: [{ assetClass: "PRIVATE_EQUITY", reason: "Legacy" }],
  };
  for (let i = 0; i < 2; i++) connectPrivateEquityBridge(report, history, id => id === "owner");
  assert.equal(report.investments.length, 1);
  assert.equal(report.totals[0].currency, "USD");
  assert.equal(report.totals[0].endValue, 900);
  assert.equal(report.excludedAssetClasses.length, 0);
  assert.throws(() =>
    connectPrivateEquityBridge({ ...report, endDate: today }, history, () => true), /boundaries/);
  const routes = readFileSync("server/routes.ts", "utf8");
  const page = readFileSync("client/src/pages/PrivateEquity.tsx", "utf8");
  const api = readFileSync("client/src/lib/api.ts", "utf8");
  assert.equal((routes.match(/await loadPrivateEquityHistory\(/g) || []).length, 2);
  assert.ok(routes.indexOf('app.get("/api/private-equity/history"') <
    routes.indexOf('app.get("/api/private-equity/:id"'));
  assert.match(page, /bulkCreatePrivateEquityFunds\(funds, asOfDate\)/);
  assert.match(page, /Statement date required/);
  assert.match(api, /JSON\.stringify\(\{ funds, asOfDate \}\)/);
  assert.match(routes, /An exact statement date is required when importing Private Equity NAVs/);
  assert.match(routes, /sourceType: "STATEMENT"/);
  assert.match(routes, /sourceFingerprint: `private-equity-statement:/);
  assert.match(routes, /asOfDate >= latestValuationDate/);
});
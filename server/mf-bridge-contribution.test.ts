import test from "node:test";
import assert from "node:assert/strict";
import { buildDatedMfHistory } from "./mf-dated-history";
import { connectMfBridge } from "./mf-bridge-contribution";
import { aggregatePeriodRows } from "@shared/period-report";
import { buildDashboardBridge, type DashboardBridgeInput } from "@shared/dashboard-bridge";
import { readFileSync } from "node:fs";

const from = "2025-09-22", to = "2026-09-02";
async function source() {
  const holdings = [
    { id: "a", portfolioId: "book", entityId: "a", entityName: "A", companyName: "Fund A",
      currency: "INR", quantity: 100, purchaseDate: "2024-01-01", purchaseValue: 800, currentValue: 2000 },
    { id: "b", portfolioId: "book", entityId: "b", entityName: "B", companyName: "Fund B",
      currency: "INR", quantity: 10, purchaseDate: "2024-01-01", purchaseValue: 100, currentValue: 200 },
    { id: "gap", portfolioId: "book", entityId: "a", entityName: "A", companyName: "Unpriced Fund",
      currency: "INR", quantity: 5, purchaseDate: "2024-01-01", purchaseValue: 100, currentValue: 100 },
  ];
  const history = await buildDatedMfHistory({
    from, to, today: "2026-09-22", holdings,
    positions: holdings.map(h => ({ ...h, ledgerIds: [], flows: null, reason: null, valuationDate: to })),
    transactions: [],
    value: async (h, units, date) => h.id === "gap" ? null :
      { marketValue: units * (date === from ? 10 : 20), priceDate: date, source: "historical_mf_nav" },
  });
  return { holdings, history };
}
function base(): DashboardBridgeInput {
  return { startDate: from, openingDate: from, endDate: to, investments: [], assetClasses: [],
    totals: [], warnings: [], excludedAssetClasses: [{ assetClass: "MUTUAL_FUND", reason: "Legacy missing snapshot" }] };
}

test("fund section and total bridge have exact scoped opening, closing, movement and exclusions", async () => {
  const { holdings, history } = await source();
  const report = base();
  // Prove replacement removes an old contribution rather than doubling it.
  report.investments = [{ ...history.investments[0], key: "legacy", endValue: 999999 }];
  connectMfBridge(report, history, holdings, id => id === "a");
  const expected = aggregatePeriodRows(history.investments.filter(row => row.entityId === "a"),
    "MUTUAL_FUND", "INR", from, to);
  assert.deepEqual(report.assetClasses[0], expected);
  assert.equal(report.totals[0].startValue, 1000);
  assert.equal(report.totals[0].endValue, 2000);
  assert.equal(report.totals[0].excludedCount, 1);
  assert.equal(report.totals[0].complete, false);
  assert.ok(report.investments.every(row => row.entityId === "a"));
  assert.equal(report.excludedAssetClasses.length, 0);
  assert.match(report.warnings.join(" "), /saved units/);
  const bridge = buildDashboardBridge(report);
  assert.equal(bridge.assetClasses[0].totalDelta, 1000);
  assert.equal(bridge.assetClasses[0].details.find((r: any) => r.key === "gap").status, "unavailable");
});

test("other assets and currencies remain separate and consolidated totals include both owners", async () => {
  const { holdings, history } = await source();
  const report = base();
  const stock = { ...history.investments[0], key: "stock", assetClass: "DIRECT_EQUITY",
    startValue: 500, endValue: 600, gain: 100 };
  const foreign = { ...stock, key: "usd", assetClass: "FOREIGN_STOCKS", currency: "USD", startValue: 30, endValue: 40 };
  report.investments = [stock, foreign];
  connectMfBridge(report, history, holdings, () => true);
  assert.equal(report.totals.find(r => r.currency === "INR")?.startValue, 1600);
  assert.equal(report.totals.find(r => r.currency === "INR")?.endValue, 2800);
  assert.equal(report.totals.find(r => r.currency === "USD")?.endValue, 40);
  assert.ok(report.investments.includes(stock));
});

test("ETF exclusion is visible only within scope; wrong boundaries are rejected", async () => {
  const { holdings, history } = await source();
  const report = base();
  connectMfBridge(report, history, [...holdings, { companyName: "Nifty 50 ETF", entityId: "b" }], id => id === "a");
  assert.equal(report.excludedAssetClasses.length, 0);
  const all = base();
  connectMfBridge(all, history, [...holdings, { companyName: "Nifty 50 ETF", entityId: "b" }], () => true);
  assert.equal(all.excludedAssetClasses[0].assetClass, "EQUITY_ETF");
  assert.throws(() => connectMfBridge(base(), { ...history, from: "2025-09-21" }, holdings, () => true), /boundaries/);
});

test("register and dashboard bridge call the same source loader, with legacy bridge MF disabled", () => {
  const routes = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
  assert.match(routes, /res\.json\(await loadConsolidatedMf\(req, tenantId/);
  assert.match(routes, /loadConsolidatedMf\(req, tenantId, \{ from: report\.openingDate, to: report\.endDate \}\)/);
  assert.match(routes, /connectMfBridge\(report, funds\.datedHistory, funds\.holdings, matchesEntity, funds\.datedEtfHistory\)/);
  assert.match(routes, /const useDatedAssetHistory = isBridgeRequest \|\| isPeriodPage/);
  assert.match(routes, /useDatedAssetHistory && p\.type === "MUTUAL_FUND"/);
  assert.match(routes, /isPeriodPage && p\.type === "FOREIGN_STOCKS"/);
  assert.match(routes, /schemeCode: liveNav\?\.schemeCode \|\| h\.schemeCode \|\| null/);
});

test("ETF contribution replaces exclusion and old rows, stays separate, and totals count each source once", async () => {
  const { holdings, history } = await source();
  const etfs = { ...history, investments: history.investments.map(row => ({
    ...row, key: `etf-${row.key}`, name: "Nifty ETF", assetClass: "EQUITY_ETF",
  })) };
  const report = base();
  report.excludedAssetClasses.push({ assetClass: "EQUITY_ETF", reason: "Old exclusion" });
  report.investments.push({ ...etfs.investments[0], endValue: 99999 });
  connectMfBridge(report, history, holdings, id => id === "a", etfs);
  assert.equal(report.excludedAssetClasses.length, 0);
  assert.equal(report.assetClasses.find(row => row.assetClass === "EQUITY_ETF")?.endValue, 2000);
  assert.equal(report.assetClasses.find(row => row.assetClass === "MUTUAL_FUND")?.endValue, 2000);
  assert.equal(report.totals[0].endValue, 4000);
  assert.equal(report.totals[0].excludedCount, 2);
  assert.equal(report.totals[0].complete, false);
  assert.match(report.warnings.join(" "), /Equity ETFs use the same saved-entry/);
  assert.equal(buildDashboardBridge(report).assetClasses.find(row => row.assetClass === "Equity ETFs")?.totalDelta, 1000);
});
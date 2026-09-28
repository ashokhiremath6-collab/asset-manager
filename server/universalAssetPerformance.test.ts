import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { performanceRateToPercentagePoints } from "../shared/asset-performance";

const comparisonSource = readFileSync("client/src/components/AssetPerformanceComparison.tsx", "utf8");
const chevronSource = readFileSync("client/src/components/ChevronHoldingsTable.tsx", "utf8");
const routesSource = readFileSync("server/routes.ts", "utf8");

test("fraction and percentage-point rates normalize to the same displayed value", () => {
  assert.equal(performanceRateToPercentagePoints(0.12, "fraction"), 12);
  assert.equal(performanceRateToPercentagePoints(12, "percentage-points"), 12);
  assert.equal(performanceRateToPercentagePoints(null, "fraction"), null);
});

test("all chevron asset details use the shared calculated-versus-reported XIRR card", () => {
  assert.match(chevronSource, /AssetPerformanceComparisonCard/);
  assert.match(chevronSource, /performanceEndpoint/);
  assert.match(comparisonSource, /Calculated XIRR/);
  assert.match(comparisonSource, /Reported XIRR/);
  assert.match(comparisonSource, /Calculated minus reported/);
  assert.match(comparisonSource, /Calculated XIRR unavailable—complete history required/);
  assert.match(comparisonSource, /not blended holding returns/);
});

test("holding performance is ledger-derived and fails closed on incomplete unit coverage", () => {
  const routeStart = routesSource.indexOf('app.get("/api/holdings/:id/performance"');
  const routeEnd = routesSource.indexOf('app.get("/api/snapshots/:id/performance"', routeStart);
  const route = routesSource.slice(routeStart, routeEnd > routeStart ? routeEnd : routeStart + 7000);

  assert.ok(routeStart >= 0);
  assert.match(route, /assertRecordBelongsToTenant/);
  assert.match(route, /withTenantDbContext/);
  assert.match(route, /buildHoldingLedgerCashFlows/);
  assert.match(route, /calculateXIRR/);
  assert.match(route, /hasUnknownCurrency/);
  assert.match(route, /afterValuationTransactions/);
  assert.match(route, /effectiveDate <= terminalIso/);
  assert.match(route, /rateUnit: "percentage-points"/);
  assert.match(route, /calculationStatus: calculatedXirr == null \? "incomplete" : "ok"/);
  // Imported purchaseValue can still be referenced for display and residual
  // classification; it must not be substituted for dated ledger cash flows.
  assert.doesNotMatch(route, /amount:\s*(?:holding|displayHolding)\.purchaseValue/);
});

test("PMS, alternatives, funds, foreign holdings, property, and insurance expose the common comparison flow", () => {
  const sources = [
    "client/src/pages/PMSDetail.tsx",
    "client/src/pages/PMS.tsx",
    "client/src/pages/Alternatives.tsx",
    "client/src/pages/MutualFunds.tsx",
    "client/src/pages/ForeignStocks.tsx",
    "client/src/pages/RealEstate.tsx",
    "client/src/pages/InsurancePolicies.tsx",
  ].map((path) => readFileSync(path, "utf8")).join("\n");

  assert.match(sources, /AssetPerformanceComparisonCard/);
  assert.match(sources, /performanceEndpoint: `\/api\/portfolios\/\$\{pms\.id\}\/real-irr`/);
  assert.match(sources, /performanceEndpoint: h\.roundoff \? undefined : `\/api\/holdings\/\$\{h\.id\}\/performance`/);
  assert.match(sources, /Record Cash Flow/);
  assert.match(sources, /complete dated investment ledger/);
});

test("Alternatives permits only the disclosed single-holding purchase basis without creating ledger entries", () => {
  const routeStart = routesSource.indexOf('app.get("/api/portfolios/alternatives-list"');
  const routeEnd = routesSource.indexOf('app.get("/api/portfolios/pms-summary"', routeStart);
  const route = routesSource.slice(routeStart, routeEnd > routeStart ? routeEnd : routeStart + 12000);

  assert.ok(routeStart >= 0);
  assert.match(route, /calculatePmsXirrComparison/);
  assert.match(route, /comparison\.invalidFlowCount/);
  assert.doesNotMatch(route, /fallbackInvestment/);
  assert.match(route, /openingPurchase: holdings\.length === 1 \?/);
  assert.match(route, /expectedOpeningDate: snapshotDateToIso\(purchase\.purchaseDate\)/);
  assert.doesNotMatch(route, /storage\.createPmsCashFlow/);
  const calculator = readFileSync("server/pms-cash-flow-xirr.ts", "utf8");
  assert.match(calculator, /hasAmbiguousHistory/);
  assert.match(calculator, /calculationBasis:/);
  assert.match(calculator, /no unrecorded intervening flows/);
});

test("purchase/current-value estimates are not presented or aggregated as XIRR", () => {
  const debt = readFileSync("client/src/pages/DebtFunds.tsx", "utf8");
  const property = readFileSync("client/src/pages/RealEstate.tsx", "utf8");
  const portfolio = readFileSync("client/src/pages/Portfolio.tsx", "utf8");
  const equityLines = readFileSync("client/src/pages/EquityHoldingsPage.tsx", "utf8");

  assert.match(debt, /irr: null/);
  assert.match(debt, />Annualized estimate</);
  assert.match(property, /irr: null/);
  assert.match(property, /Annualized estimate/);
  assert.match(portfolio, /performanceEndpoint:[\s\S]*\/api\/holdings\/\$\{h\.id\}\/performance/);
  assert.match(equityLines, /calculationStatus: "not-applicable"/);
});
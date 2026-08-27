import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const routes = fs.readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
const aiInsights = fs.readFileSync(new URL("./ai-insights.ts", import.meta.url), "utf8");

function routeBody(startMarker: string, endMarker: string): string {
  const start = routes.indexOf(startMarker);
  const end = routes.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(start, -1, `missing route marker: ${startMarker}`);
  assert.notEqual(end, -1, `missing route end marker: ${endMarker}`);
  return routes.slice(start, end);
}

test("dashboard includes only resolved investment insurance value", () => {
  const dashboard = routeBody('app.get("/api/dashboard"', "// ─── Performance Scorecard");
  assert.match(dashboard, /getInsurancePolicies\(undefined, tenantId\)/);
  assert.match(dashboard, /insuranceInvestmentValue\(policy\)/);
  assert.match(dashboard, /typeBreakdown\["Insurance Investments"\]/);
  assert.doesNotMatch(dashboard, /policy\.(?:premiumAmount|sumAssured)/);
});

test("family summary distributes investment insurance by owning entity only", () => {
  const familySummary = routeBody('app.get("/api/family-groups/summary"', 'app.patch("/api/family-groups/:id"');
  assert.match(familySummary, /getInsurancePolicies\(undefined, tenantId\)/);
  assert.match(familySummary, /resolvedInsurancePurpose\(policy\) === "INVESTMENT"/);
  assert.match(familySummary, /resolveGroupForEntity\(policy\.entityId, ashokFallbackId\)/);
  assert.match(familySummary, /"INSURANCE_INVESTMENT"/);
  assert.doesNotMatch(familySummary, /policy\.(?:premiumAmount|sumAssured)/);
});

test("AI portfolio context requires and applies the active tenant", () => {
  assert.match(aiInsights, /buildPortfolioContext\(tenantId: string\)/);
  assert.match(aiInsights, /getInsurancePolicies\(undefined, tenantId\)/);
  assert.doesNotMatch(aiInsights, /storage\.get(?:Portfolios|Entities|PrivateInvestments|PrivateEquityFunds|Decisions|Goals|Watchlist|DebtFunds|FixedIncomeHoldings|InsurancePolicies)\(\)/);
  assert.match(routes, /generateInsight\(\{ type, question \}, tenantId\)/);
});
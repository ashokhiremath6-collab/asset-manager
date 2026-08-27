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

test("dashboard net worth never loads or aggregates insurance policies", () => {
  const dashboard = routeBody('app.get("/api/dashboard"', "// ─── Performance Scorecard");
  assert.doesNotMatch(dashboard, /getInsurancePolicies|Insurance Policies|insuranceTotal/);
});

test("family summary never loads or distributes insurance policies", () => {
  const familySummary = routeBody('app.get("/api/family-groups/summary"', 'app.patch("/api/family-groups/:id"');
  assert.doesNotMatch(familySummary, /getInsurancePolicies|INSURANCE_DIRECT|Insurance Policies/);
});

test("AI portfolio context requires and applies the active tenant", () => {
  assert.match(aiInsights, /buildPortfolioContext\(tenantId: string\)/);
  assert.match(aiInsights, /getInsurancePolicies\(undefined, tenantId\)/);
  assert.doesNotMatch(aiInsights, /storage\.get(?:Portfolios|Entities|PrivateInvestments|PrivateEquityFunds|Decisions|Goals|Watchlist|DebtFunds|FixedIncomeHoldings|InsurancePolicies)\(\)/);
  assert.match(routes, /generateInsight\(\{ type, question \}, tenantId\)/);
});
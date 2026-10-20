import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const routes = fs.readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
const aiInsights = fs.readFileSync(new URL("./ai-insights.ts", import.meta.url), "utf8");
const currentAggregation = fs.readFileSync(
  new URL("./current-value-aggregation.ts", import.meta.url),
  "utf8",
);

function routeBody(startMarker: string, endMarker: string): string {
  const start = routes.indexOf(startMarker);
  const end = routes.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(start, -1, `missing route marker: ${startMarker}`);
  assert.notEqual(end, -1, `missing route end marker: ${endMarker}`);
  return routes.slice(start, end);
}

test("dashboard includes only resolved investment insurance value", () => {
  const dashboard = routeBody("async function loadDashboardSummary(", 'app.get("/api/dashboard"');
  assert.match(dashboard, /getInsurancePolicies\(undefined, tenantId\)/);
  assert.match(dashboard, /buildCanonicalRowSlices\(\{[\s\S]*insurance: insurancePolicies/);
  assert.match(currentAggregation, /insuranceInvestmentValue, isCurrentInsuranceInvestment/);
  assert.match(currentAggregation, /!row\.archivedAt && resolvedInsurancePurpose\(row\) === "INVESTMENT"/);
  assert.match(dashboard, /typeBreakdown\["Insurance Investments"\]/);
  assert.doesNotMatch(dashboard, /policy\.(?:premiumAmount|sumAssured)/);
});

test("family summary distributes investment insurance by owning entity only", () => {
  const familySummary = routeBody('app.get("/api/family-groups/summary"', 'app.patch("/api/family-groups/:id"');
  assert.match(familySummary, /getInsurancePolicies\(undefined, tenantId\)/);
  assert.match(familySummary, /buildCanonicalRowSlices\(\{[\s\S]*insurance: insurancePolicies/);
  assert.match(currentAggregation, /!row\.archivedAt && resolvedInsurancePurpose\(row\) === "INVESTMENT"/);
  assert.match(familySummary, /resolveGroupForEntity\(policy\.entityId, ashokFallbackId\)/);
  assert.match(familySummary, /"INSURANCE_INVESTMENT"/);
  assert.doesNotMatch(familySummary, /policy\.(?:premiumAmount|sumAssured)/);
});

test("renewal creates the replacement and archives the old policy in one tenant transaction", () => {
  const renewal = routeBody('app.post("/api/insurance-policies/:id/renew"', 'app.put("/api/insurance-policies/:id"');
  assert.match(renewal, /withTenantDbContext/);
  assert.match(renewal, /archiveInsurancePolicyForRenewal\(oldPolicyId, tenantId, tx\)/);
  assert.match(renewal, /createInsurancePolicy/);
  assert.match(renewal, /renewedFromPolicyId: oldPolicyId/);
  assert.match(renewal, /upsertInsurancePolicyDocument/);
});

test("archived policies and their retained documents are immutable", () => {
  const mutations = routeBody('app.put("/api/insurance-policies/:id"', 'app.delete("/api/insurance-policies"');
  assert.match(mutations, /Archived policies are read-only/);
  assert.match(mutations, /Archived policies cannot be deleted/);
  assert.match(mutations, /Archived policy documents are read-only/);
  assert.match(mutations, /Archived policy documents cannot be deleted/);
  const storageSource = fs.readFileSync(new URL("./storage.ts", import.meta.url), "utf8");
  const deleteMethod = storageSource.slice(
    storageSource.indexOf("async deleteInsurancePolicy("),
    storageSource.indexOf("async upsertInsurancePolicyDocument("),
  );
  assert.match(deleteMethod, /isNull\(insurancePolicies\.archivedAt\)/);
});

test("AI portfolio context requires and applies the active tenant", () => {
  assert.match(aiInsights, /buildPortfolioContext\(tenantId: string, userId: string,/);
  assert.match(aiInsights, /insightValuationContext\(basis, dashboard\)/);
  assert.doesNotMatch(aiInsights, /getInsurancePolicies|insuranceInvestmentValue|totalValueInr \+=/);
  assert.doesNotMatch(aiInsights, /storage\.get(?:Portfolios|Entities|PrivateInvestments|PrivateEquityFunds|Decisions|Goals|Watchlist|DebtFunds|FixedIncomeHoldings|InsurancePolicies)\(\)/);
  assert.match(routes, /generateInsight\(\{ type, question \}, tenantId, getUserId\(req\), dashboard, valuationBasis, healthReport\)/);
});
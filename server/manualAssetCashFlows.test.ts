import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { calculatePmsXirrComparison } from "./pms-cash-flow-xirr";
import { isManualLedgerSource, selectLatestActiveManualValuation } from "./manual-asset-ledger";

const schemaSource = readFileSync("shared/schema.ts", "utf8");
const rlsSource = readFileSync("scripts/applyRlsPolicies.ts", "utf8");
const routesSource = readFileSync("server/routes.ts", "utf8");

test("equity-line cash-flow access requires its exact bucket within the authenticated tenant", () => {
  assert.match(routesSource, /case "PROMOTER":[\s\S]*case "IIFL": table = equityLineHoldings/);
  assert.match(routesSource, /eq\(table\.tenantId, tenantId\)/);
  assert.match(routesSource, /assetClass === "IIFL" \|\| assetClass === "PROMOTER"\) && row\.bucket !== assetClass/);
  assert.match(routesSource, /assetClass === "PRIVATE_EQUITY" \|\| assetClass === "IIFL" \|\| assetClass === "PROMOTER"/);
  assert.match(routesSource, /deleteIiflWithoutManualHistory/);
  assert.match(schemaSource, /manual_asset_flows_class_check[^\n]*'PROMOTER','IIFL'/);
});

test("manual asset cash flows are tenant-scoped, constrained, and append-only under forced RLS", () => {
  const tableStart = schemaSource.indexOf('pgTable("manual_asset_cash_flows"');
  const tableEnd = schemaSource.indexOf('pgTable("asset_valuation_observations"', tableStart);
  const table = schemaSource.slice(tableStart, tableEnd);
  assert.ok(tableStart >= 0);
  assert.match(table, /tenantId: varchar\("tenant_id"\)\.notNull/);
  assert.match(table, /manual_asset_flows_amount_check[\s\S]*> 0/);
  assert.match(table, /manual_asset_flows_parent_check/);
  assert.match(table, /manual_asset_flows_income_net_check/);
  assert.match(table, /evidenceReference: text\("evidence_reference"\)/);
  assert.match(table, /DEBT_FUND[\s\S]*FIXED_INCOME[\s\S]*REAL_ESTATE[\s\S]*INSURANCE_INVESTMENT[\s\S]*PRIVATE_EQUITY[\s\S]*PRIVATE_INVESTMENT/);

  assert.match(rlsSource, /"manual_asset_cash_flows"/);
  assert.match(rlsSource, /FOR SELECT USING \(tenant_id = current_app_tenant_id\(\)\)/);
  assert.match(rlsSource, /actor_user_id = current_app_user_id\(\)/);
  assert.match(rlsSource, /ALTER TABLE \$\{table\} FORCE ROW LEVEL SECURITY/);
  assert.doesNotMatch(rlsSource, /manual_asset_cash_flows_update_policy/);
  assert.doesNotMatch(rlsSource, /manual_asset_cash_flows_delete_policy/);
});

test("manual routes derive boundaries and only admit manual source records", () => {
  const start = routesSource.indexOf('app.get("/api/manual-assets/:assetClass/:id/cash-flows"');
  const end = routesSource.indexOf("// ─── Google OAuth", start);
  const routes = routesSource.slice(start, end);
  assert.ok(start >= 0);
  assert.match(routes, /req\.isAuthenticated\(\)/);
  assert.match(routes, /resolveManualLedgerAsset\(tx, tenantId, assetClass/);
  assert.match(routesSource, /eq\(table\.tenantId, tenantId\)/);
  assert.match(routes, /This endpoint accepts MANUAL source entries only/);
  assert.match(routes, /sourceType: "MANUAL"/);
  assert.match(routes, /eq\(manualAssetCashFlows\.sourceType, "MANUAL"\)/);
  assert.match(
    routesSource,
    /assetClass === "INSURANCE_INVESTMENT" && resolvedInsurancePurpose\(row\) !== "INVESTMENT"/,
  );
  assert.match(routes, /Entry date cannot be in the future/);
  assert.match(routes, /amount must equal grossAmount minus withholdingTax/);
  assert.match(routes, /kind: "VALUATION"/);
  assert.match(routes, /eq\(assetValuationObservations\.sourceType, "MANUAL"\)/);
  assert.match(routes, /withTenantDbContext/);
  assert.match(routes, /tx\.insert\(assetValuationObservations\)/);
  assert.doesNotMatch(routes, /purchasePrice|purchaseDate|investedAmount|currentValuation/);
  assert.match(routes, /currentValue: latestValuation \? Number\(latestValuation\.amount\) : NaN/);
});

test("a malformed active manual flow fails closed rather than producing fallback XIRR", () => {
  const comparison = calculatePmsXirrComparison({
    flows: [
      { id: "bad", date: "2024-02-31", amount: 100, type: "INVESTMENT", entryKind: "ORIGINAL" },
    ],
    currentValue: 120,
    terminalDate: "2025-01-01",
  });
  assert.equal(comparison.invalidFlowCount, 1);
  assert.equal(comparison.calculatedXirr, null);
  assert.equal(comparison.calculatedPostTaxXirr, null);
});

test("a terminal valuation without manual flows cannot become a purchase-value fallback XIRR", () => {
  const comparison = calculatePmsXirrComparison({
    flows: [],
    currentValue: 120,
    terminalDate: "2025-01-01",
  });
  assert.equal(comparison.calculatedXirr, null);
  assert.equal(comparison.includedFlowCount, 0);
});

test("manual flow sign mapping, tax treatment, and post-terminal exclusion are executable", () => {
  const comparison = calculatePmsXirrComparison({
    flows: [
      { date: "2024-01-01", amount: 1_000, type: "INVESTMENT" },
      { date: "2024-06-01", amount: 100, grossAmount: 125, type: "INTEREST" },
      { date: "2024-07-01", amount: 50, type: "WITHDRAWAL" },
      { date: "2025-02-01", amount: 999, type: "DISTRIBUTION" },
    ],
    currentValue: 1_100,
    terminalDate: "2025-01-01",
  });
  assert.equal(comparison.totalInvested, 1_000);
  assert.equal(comparison.totalReturned, 150);
  assert.equal(comparison.totalGrossReturned, 175);
  assert.equal(comparison.totalTaxPaid, 25);
  assert.equal(comparison.afterValuationFlowCount, 1);
  assert.equal(comparison.includedFlowCount, 3);
  assert.notEqual(comparison.calculatedXirr, null);
  assert.notEqual(comparison.calculatedPostTaxXirr, null);
  assert.notEqual(comparison.calculatedXirr, comparison.calculatedPostTaxXirr);
});

test("latest terminal valuation follows correction lineage and real calendar dates", () => {
  const corrected = selectLatestActiveManualValuation([
    { id: "old", valuationDate: "2024-12-31", amount: "100", entryKind: "ORIGINAL", createdAt: new Date("2025-01-01") },
    { id: "replacement", valuationDate: "2024-12-31", amount: "120", entryKind: "CORRECTION", supersedesId: "old", createdAt: new Date("2025-01-02") },
    { id: "newest", valuationDate: "2025-01-31", amount: "130", entryKind: "ORIGINAL", createdAt: new Date("2025-02-01") },
  ]);
  assert.equal(corrected.malformed, false);
  assert.equal(corrected.latest?.id, "newest");

  const malformed = selectLatestActiveManualValuation([
    { id: "impossible", valuationDate: "2025-02-30", amount: "100", entryKind: "ORIGINAL" },
  ]);
  assert.equal(malformed.malformed, true);
  assert.equal(malformed.latest, null);
});

test("only explicit manual provenance is accepted for staged ledger writes", () => {
  assert.equal(isManualLedgerSource(undefined, undefined), true);
  assert.equal(isManualLedgerSource("MANUAL", "MANUAL"), true);
  assert.equal(isManualLedgerSource("IMPORT", undefined), false);
  assert.equal(isManualLedgerSource(undefined, "STATEMENT"), false);
  assert.equal(isManualLedgerSource("", undefined), false);
});
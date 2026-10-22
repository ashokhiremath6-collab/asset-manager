import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { aggregateDashboardAssetClasses } from "./dashboard-aggregation";

test("headline is only the sum of already-valued asset-class INR contributions", () => {
  const crore = 10_000_000;
  const values = Object.freeze({
    "Direct Equity": 26 * crore,
    PMS: 71 * crore,
    "Mutual Funds": 22 * crore,
    LRS: 33 * crore,
    "Real Estate": 104 * crore,
    IIFL: 28 * crore,
    "Private Investments": 15 * crore,
    "Bank Cash": 13 * crore,
    Other: 58 * crore,
  });
  const result = aggregateDashboardAssetClasses(values);
  assert.equal(result.totalValue, 370 * crore);
  assert.deepEqual(result.typeBreakdown, values);
  assert.deepEqual(aggregateDashboardAssetClasses(values), result);
  result.typeBreakdown.PMS = 0;
  assert.equal(aggregateDashboardAssetClasses(values).typeBreakdown.PMS, 71 * crore);
});

test("zero and negative supplied balances are retained without financial reinterpretation", () => {
  assert.deepEqual(aggregateDashboardAssetClasses({ Cash: -500, Equity: 1200, Other: 0 }), {
    totalValue: 700, typeBreakdown: { Cash: -500, Equity: 1200, Other: 0 },
  });
  assert.deepEqual(aggregateDashboardAssetClasses({}), { totalValue: 0, typeBreakdown: {} });
});

test("invalid reader output is explicit and is never silently replaced with zero", () => {
  for (const value of [NaN, Infinity, -Infinity, null, undefined, "100"]) {
    assert.throws(() => aggregateDashboardAssetClasses({ PMS: value as number }), /invalid INR contribution: PMS/);
  }
});

const routes = ts.createSourceFile("routes.ts",
  readFileSync(new URL("./routes.ts", import.meta.url), "utf8"),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

function functionBody(name: string): string {
  let found: ts.FunctionDeclaration | undefined;
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node;
    ts.forEachChild(node, visit);
  }
  visit(routes);
  assert.ok(found?.body, `${name} must have an explicit process boundary`);
  return found.body.getText(routes);
}

test("Dashboard cannot independently price, convert, select snapshots or modify investment records", () => {
  const body = functionBody("loadDashboardSummary");
  assert.match(body, /readCurrentAssetClassValues\(/);
  assert.match(body, /aggregateDashboardAssetClasses\(assets\.typeBreakdown\)/);
  for (const forbidden of [
    "projectCurrentStockValuation", "valueLiveHolding", "computeMfLiveDelta",
    "priceDebtFundRows", "priceEquityLines", "getLiveQuotes",
    "getClosingExchangeRate", "getPersistedClosingFxRate", "resolveCanonicalInrRates",
    "canonicalSnapshotBaseValue", "selectCanonicalSnapshot", "overlayHoldingRows",
    "buildCanonicalRowSlices", "convertBankCashRowsToInr", "dashboardReadingPosition",
  ]) {
    assert.doesNotMatch(body, new RegExp(`\\b${forbidden}\\(`), `${forbidden} belongs to the asset reader`);
  }
  assert.doesNotMatch(body, /\b(?:grandTotal|totalValue)\s*\+=/);
  assert.doesNotMatch(body, /storage\.(?:create|update|delete|insert|save)\w*\(/);
});

test("asset reader does not own a competing Dashboard headline or write financial records", () => {
  const body = functionBody("readCurrentAssetClassValues");
  assert.doesNotMatch(body, /\bgrandTotal\b/);
  assert.doesNotMatch(body, /saveDashboardValuationReading\(/);
  assert.doesNotMatch(body, /storage\.(?:create|update|delete|insert|save)\w*\(/);
});

test("pure Dashboard arithmetic has no asset, storage or pricing dependencies", () => {
  const source = ts.createSourceFile("dashboard-aggregation.ts",
    readFileSync(new URL("./dashboard-aggregation.ts", import.meta.url), "utf8"),
    ts.ScriptTarget.Latest, true);
  assert.equal(source.statements.filter(ts.isImportDeclaration).length, 0);
});

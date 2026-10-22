import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { aggregateFamilyAssetValues, type FamilyValuedAccount } from "./family-summary-aggregation";

const groups = [
  { id: "primary", name: "Primary Family", isConsolidated: false },
  { id: "other", name: "Varun Family", isConsolidated: false },
  { id: "all", name: "Whole Family", isConsolidated: true },
];
const members = [{ groupId: "primary", entityName: "Owner A" }, { groupId: "other", entityName: "Owner B" }];
const mark = { value: 700, currency: "INR", asOfDate: "2026-10-21", source: "statement", status: "stale" };
const account = (input: Partial<FamilyValuedAccount> = {}): FamilyValuedAccount => ({
  id: "portfolio", name: "Shared PMS", type: "PMS", assetClass: "PMS",
  valueInr: 1000.25, snapshotDate: "2026-10-21",
  fallbackEntityName: "Owner A", fallbackGroupId: "primary", valuationSource: "statement",
  positions: [{ entityName: "Owner B", valueInr: 700, investedValueInr: null, valuation: mark }],
  ...input,
});

test("owner values and the exact residual are allocated without changing supplied values or dates", () => {
  const input = account();
  const original = JSON.stringify(input);
  const result = aggregateFamilyAssetValues(groups, members, [input]);
  assert.equal(result.groups[0].totalCurrent, 300.25);
  assert.equal(result.groups[1].totalCurrent, 700);
  assert.equal(result.knownValueInr, 1000.25);
  assert.equal(result.consolidated?.totalCurrent, 1000.25);
  assert.equal(result.unassigned.length, 0);
  assert.equal(result.groups[1].portfolios[0].snapshotDate, "2026-10-21");
  assert.equal(result.groups[1].portfolios[0].irr, null);
  assert.equal(JSON.stringify(input), original);
  assert.deepEqual(aggregateFamilyAssetValues(groups, members, [input]), result);
});

test("all asset classes retain their authoritative values and classifications", () => {
  const classes = ["Direct Equity", "PMS", "Mutual Funds", "Equity ETFs", "LRS", "Private Investments",
    "Private Equity", "Insurance Investments", "Debt Funds", "Real Estate", "Fixed Income",
    "Promoter Investments", "IIFL", "Bank Cash", "Short Term Funds",
    "Alternatives — Invits", "Alternatives — Jewellery", "Alternatives — Commodity"];
  const inputs = classes.map((assetClass, index) => account({
    id: String(index), assetClass, type: assetClass, valueInr: (index + 1) * 100,
    positions: [], fallbackGroupId: "all",
  }));
  const result = aggregateFamilyAssetValues(groups, members, inputs);
  const expected = inputs.reduce((sum, row) => sum + row.valueInr, 0);
  assert.equal(result.knownValueInr, expected);
  assert.equal(result.groups.reduce((sum, group) => sum + group.totalCurrent, 0), expected);
  assert.deepEqual(Object.fromEntries(result.consolidated!.assets.map(row => [row.label, row.value])),
    Object.fromEntries(inputs.map(row => [row.assetClass, row.valueInr])));
});

test("stale membership and unknown ownership fall back once, never drop or double-count values", () => {
  const result = aggregateFamilyAssetValues(groups,
    [...members, { groupId: "deleted", entityName: "Unknown Owner" }],
    [account({ fallbackEntityName: null, fallbackGroupId: "deleted",
      positions: [{ entityName: "Unknown Owner", valueInr: 1000.25, investedValueInr: null, valuation: mark }] })]);
  assert.equal(result.groups[0].totalCurrent, 1000.25);
  assert.equal(result.groups[1].totalCurrent, 0);
  assert.equal(result.unassigned.length, 0);
  assert.equal(result.knownValueInr, 1000.25);
});

test("without configured branches the known total survives in unassigned, counted only once", () => {
  const result = aggregateFamilyAssetValues([], [], [account()]);
  assert.equal(result.knownValueInr, 1000.25);
  assert.equal(result.unassigned.reduce((sum, row) => sum + row.currentValue, 0), result.knownValueInr);
  assert.equal(result.groups.length, 0);
  assert.equal(result.consolidated, null);
});

test("negative balances and unavailable evidence survive aggregation without inventing returns", () => {
  const unavailable = { ...mark, value: null, status: "unavailable" };
  const result = aggregateFamilyAssetValues(groups, members, [
    account({ id: "CASH", name: "Bank Cash", type: "BANK_CASH", assetClass: "Bank Cash", valueInr: -50,
      positions: [{ entityName: "Owner A", valueInr: -50, investedValueInr: null, valuation: mark }] }),
    account({ id: "CASH", name: "Bank Cash", type: "BANK_CASH", assetClass: "Bank Cash", valueInr: 0,
      positions: [{ entityName: "Owner A", valueInr: 0, investedValueInr: null, valuation: unavailable }] }),
  ]);
  assert.equal(result.knownValueInr, -50);
  const cash = result.groups[0].portfolios[0];
  assert.equal(cash.currentValue, -50);
  assert.equal(cash.valuationCoverage.unavailable, 1);
  assert.equal(cash.irr, null);
  assert.equal(cash.gain, null);
});

test("Family Summary route and presentation cannot independently revalue or average XIRRs", () => {
  const text = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
  const source = ts.createSourceFile("routes.ts", text, ts.ScriptTarget.Latest, true);
  let handler: ts.Node | undefined;
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === "/api/family-groups/summary") {
      handler = node.arguments.at(-1);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(handler);
  const body = handler.getText(source);
  assert.match(body, /readCurrentAssetClassValues\(/);
  assert.match(body, /aggregateFamilyAssetValues\(/);
  for (const forbidden of ["getLiveQuotes", "getPersistedClosingFxRate", "computeMfLiveDelta",
    "valueLiveHolding", "canonicalSnapshotBaseValue", "weightedIrr", "selectCanonicalSnapshot",
    "buildCanonicalRowSlices", "convertBankCashRowsToInr", "overlayHoldingRead"]) {
    assert.doesNotMatch(body, new RegExp(`\\b${forbidden}\\(`));
  }
  const client = readFileSync(new URL("../client/src/pages/FamilySummary.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(client, /groupWeightedXirr|xirr\s*\?\?\s*0/);
  assert.match(client, /A verified cash-flow XIRR is not available/);
});

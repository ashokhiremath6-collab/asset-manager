import assert from "node:assert/strict";
import { test } from "node:test";
import type { CasParseResult } from "./cas-parser";
import { selectCasImportRows } from "./cas-import-selection";

const fund = {
  isin: "INF000000001", schemeName: "Synthetic Fund", folioNo: "TEST-1",
  units: 10, avgCost: 10, totalCost: 100, currentNav: 12, currentValue: 120,
  unrealisedGain: 20, annualisedReturn: null,
};
const result = {
  mutualFunds: { folios: [fund], totalValue: 120 },
  fixedIncomeHoldings: [{ isin: "IN0000000001", companyName: "Synthetic Bond",
    instrumentType: "CORPORATE_BOND", couponRate: null, maturityDate: null,
    quantity: 1, faceValuePerUnit: 100, marketPrice: 100, currentValue: 100 }],
  insurancePolicies: [{ policyNumber: "TEST", policyName: "Synthetic Policy",
    insurer: "Synthetic Insurer", planName: null, premiumAmount: 10, sumAssured: 100,
    currentValue: 15, maturityDate: null, units: null, nav: null }],
} as CasParseResult;

test("CAS confirmation selects only server-parsed figures and permits a reviewed subset", () => {
  const selected = selectCasImportRows(result, [{ ...fund, isDebtFund: false }], [], []);
  assert.strictEqual(selected.mutualFunds[0], fund);
  assert.deepEqual(selected.fixedIncome, []);
  assert.throws(() => selectCasImportRows(result, [{ ...fund, currentValue: 1200 }], [], []), /differs/);
  assert.throws(() => selectCasImportRows(result, [fund, fund], [], []), /differs/);
  assert.throws(() => selectCasImportRows(result, [], [{ ...result.fixedIncomeHoldings[0], quantity: 2 }], []), /differs/);
  assert.throws(() => selectCasImportRows(result, [], [], [{ ...result.insurancePolicies[0], currentValue: 150 }]), /differs/);
  assert.throws(() => selectCasImportRows(result, {}, [], []), /Invalid/);
});

test("CAS review survives JSON transport of optional parser fields", () => {
  const source = { ...result.fixedIncomeHoldings[0], notes: undefined };
  const parsed = { ...result, fixedIncomeHoldings: [source] };
  const browserSelection = JSON.parse(JSON.stringify(source));
  assert.strictEqual(selectCasImportRows(parsed, [], [browserSelection], []).fixedIncome[0], source);
});
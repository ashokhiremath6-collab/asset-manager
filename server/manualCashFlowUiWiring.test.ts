import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path: string) => fs.readFileSync(new URL(`../client/src/${path}`, import.meta.url), "utf8");
const dialog = read("components/ManualCashFlowDialog.tsx");
const chevron = read("components/ChevronHoldingsTable.tsx");
const endpointUtility = read("lib/manualCashFlowEndpoint.ts");

test("manual cash-flow dialog uses the atomic batch and history contracts", () => {
  assert.match(endpointUtility, /\/api\/manual-assets\/\$\{target\.assetClass\}\/\$\{target\.id\}\/\$\{suffix\}/);
  assert.match(dialog, /apiRequest\("POST"[\s\S]*"cash-flows\/batch"[\s\S]*\{ entries: staged \}/);
  assert.match(dialog, /apiRequest\("GET", flowsEndpoint\)/);
  assert.match(dialog, /data\?\.entries \|\| data\?\.history \|\|/);
  assert.match(dialog, /kind: isValuation \? "VALUATION" : "FLOW"/);
  assert.match(dialog, /evidenceReference/);
  assert.match(dialog, /grossAmount != null/);
  assert.match(dialog, /!isValuation && gross === 0/);
  assert.match(dialog, /entryKind: editingParent\.entryKind, supersedesId: editingParent\.entry\.id/);
  assert.match(dialog, /entryKind: "REVERSAL",\s+supersedesId: entry\.id/);
  assert.match(dialog, /Correct entry/);
  assert.match(dialog, /Record reversal/);
  assert.match(dialog, /Replacement staged/);
  for (const type of ["INVESTMENT", "WITHDRAWAL", "DISTRIBUTION", "INTEREST", "DIVIDEND", "PRINCIPAL_REPAYMENT", "TAX_PAYMENT", "TERMINAL_VALUATION"]) {
    assert.match(dialog, new RegExp(`"${type}"`));
  }
});

test("only the six manual-ledger asset families expose targets", () => {
  const expected: Array<[string, string]> = [
    ["pages/DebtFunds.tsx", "DEBT_FUND"],
    ["pages/FixedIncome.tsx", "FIXED_INCOME"],
    ["pages/RealEstate.tsx", "REAL_ESTATE"],
    ["pages/PrivateEquity.tsx", "PRIVATE_EQUITY"],
    ["pages/PrivateInvestments.tsx", "PRIVATE_INVESTMENT"],
    ["pages/InsurancePolicies.tsx", "INSURANCE_INVESTMENT"],
  ];
  for (const [path, assetClass] of expected) {
    assert.match(read(path), new RegExp(`assetClass: "${assetClass}"`), `${path} is not wired`);
  }
  assert.match(chevron, /manualCashFlowTarget\?: ManualCashFlowTarget/);
  assert.match(chevron, /manualCashFlowEndpoint\(row\.manualCashFlowTarget, "performance"\)/);
  for (const path of ["pages/PMS.tsx", "pages/Alternatives.tsx", "pages/BankCash.tsx"]) {
    assert.doesNotMatch(read(path), /manualCashFlowTarget/, `${path} must retain its existing entry path`);
  }
});

test("eligible asset pages expose the inline staged-entry workspace", () => {
  const pages = [
    "pages/DebtFunds.tsx",
    "pages/FixedIncome.tsx",
    "pages/RealEstate.tsx",
    "pages/PrivateEquity.tsx",
    "pages/PrivateInvestments.tsx",
    "pages/InsurancePolicies.tsx",
  ];
  const panel = read("components/ManualCashFlowEntryPanel.tsx");
  assert.match(panel, /data-testid="button-open-manual-cash-flow-entry"/);
  assert.match(panel, /data-testid="button-close-manual-cash-flow-entry"/);
  assert.match(panel, /data-testid="manual-cash-flow-entry-panel"/);
  assert.match(panel, /data-testid="select-cash-flow-target"/);
  assert.match(panel, /cash-flows\/batch/);
  assert.match(panel, /Correct entry/);
  assert.match(panel, /Record reversal/);
  for (const path of pages) {
    assert.match(read(path), /ManualCashFlowEntryPanel/, `${path} must render page-level entry`);
  }
});
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertPmsStatementDateAvailable, classifyPmsStatement, validatePmsValuation, choosePmsInitialCapital,
  issuePmsStatementReceipt, verifyPmsStatementReceipt } from "./pms-statement-semantics";

test("account-performance opening capital is distinct from net capital and holdings cost", () => {
  const july = classifyPmsStatement({
    statementKind: "account_performance", initialInvestmentLabel: "Initial Investment",
    initialInvestment: 3500000, invested: 3401872, holdingsCost: 12000000,
  });
  assert.equal(july.initialInvestment, 3500000);
  assert.equal(choosePmsInitialCapital([], 2500000, july.initialInvestment).initialInvestment, 3500000);
});
test("holdings report cannot invent or overwrite initial investment even if AI assigns its cost to capital", () => {
  const august = classifyPmsStatement({
    statementKind: "holdings", initialInvestmentLabel: "Initial Investment",
    initialInvestment: 14637929.50, invested: 14637929.50,
    holdingsCost: 12516834.64, unrealizedGain: 2121094.86,
  });
  assert.equal(august.initialInvestment, null);
  assert.deepEqual(choosePmsInitialCapital([3500000], 14637929.50, august.initialInvestment),
    { initialInvestment: 3500000, basis: "confirmed_initial" });
  assert.equal(validatePmsValuation(august, 14637929.50), null);
  assert.match(validatePmsValuation(august, 12516834.64)!, /does not equal/);
});
test("unrecognised labels and net contributions never become initial investment", () => {
  for (const initialInvestmentLabel of ["Total Cost", "Net Contribution", "Capital In", "Opening Market Value", null]) {
    assert.equal(classifyPmsStatement({ statementKind: "account_performance",
      initialInvestmentLabel, initialInvestment: 8000000 }).initialInvestment, null);
  }
});
test("unknown and partial reports fail closed instead of guessing capital or total valuation", () => {
  assert.equal(classifyPmsStatement({ invested: 8000000 }).initialInvestment, null);
  assert.equal(choosePmsInitialCapital([], null, null).initialInvestment, null);
  assert.match(validatePmsValuation(classifyPmsStatement({ statementKind: "holdings" }), 300000)!, /complete/);
});
test("conflicting confirmed initial capital blocks imports; repeats and backdated statements are stable", () => {
  assert.throws(() => choosePmsInitialCapital([3500000], null, 2500000), /conflicts/);
  assert.throws(() => choosePmsInitialCapital([3500000, 2500000], null, null), /conflicts/);
  assert.equal(choosePmsInitialCapital([3500000, 3500000], null, 3500000).initialInvestment, 3500000);
  assert.deepEqual(choosePmsInitialCapital([], 3500000, null), { initialInvestment: 3500000, basis: "legacy_unverified" });
});
test("negative holdings gain reconciles without forcing market value above cost", () => {
  const evidence = classifyPmsStatement({ statementKind: "holdings", holdingsCost: 1000, unrealizedGain: -400 });
  assert.equal(validatePmsValuation(evidence, 600), null);
  assert.equal(validatePmsValuation(evidence, 603.70), null);
  assert.match(validatePmsValuation(evidence, 2600)!, /does not equal/);
});
test("Girik's 29-paise difference does not block or rewrite statement evidence", () => {
  const evidence = classifyPmsStatement({
    statementKind: "holdings", holdingsCost: 43062634.78, unrealizedGain: 8732875,
  });
  const original = structuredClone(evidence);
  assert.equal(validatePmsValuation(evidence, 51795510.07), null);
  assert.deepEqual(evidence, original);
});
test("PMS reconciliation applies the INR materiality boundary in both directions", () => {
  const evidence = classifyPmsStatement({
    statementKind: "holdings", holdingsCost: 100000, unrealizedGain: 20000,
  });
  for (const sign of [-1, 1]) {
    assert.equal(validatePmsValuation(evidence, 120000 + sign * 1999.99), null);
    assert.match(validatePmsValuation(evidence, 120000 + sign * 2000)!, /₹2,000 or more/);
    assert.match(validatePmsValuation(evidence, 120000 + sign * 3000)!, /₹2,000 or more/);
  }
});
test("materiality never waives missing or invalid valuation evidence", () => {
  const evidence = classifyPmsStatement({
    statementKind: "holdings", holdingsCost: 100000, unrealizedGain: 20000,
  });
  for (const value of [null, NaN, Infinity, -1])
    assert.match(validatePmsValuation(evidence, value)!, /valid complete/);
  for (const value of [null, NaN, Infinity])
    assert.match(validatePmsValuation({ ...evidence, holdingsCost: value }, 120000)!, /missing/);
});
test("review evidence is bound to file, tenant, and actor and cannot be changed by the browser", () => {
  const evidence = classifyPmsStatement({ statementKind: "holdings", holdingsCost: 1000, unrealizedGain: -400 });
  const file = Buffer.from("synthetic statement");
  const receipt = issuePmsStatementReceipt(evidence, file, "tenant-a", "actor-a");
  assert.deepEqual(verifyPmsStatementReceipt(receipt, file, "tenant-a", "actor-a"), evidence);
  assert.throws(() => verifyPmsStatementReceipt(receipt, Buffer.from("different"), "tenant-a", "actor-a"), /review/);
  assert.throws(() => verifyPmsStatementReceipt(receipt, file, "tenant-b", "actor-a"), /review/);
  assert.throws(() => verifyPmsStatementReceipt(receipt, file, "tenant-a", "actor-b"), /review/);
  assert.throws(() => verifyPmsStatementReceipt("tampered." + receipt.split(".")[1], file, "tenant-a", "actor-a"), /review/);
});

test("duplicate PMS statement dates are rejected before snapshots or cash flows can be added", () => {
  assert.doesNotThrow(() => assertPmsStatementDateAvailable([
    { asOfDate: "2026-03-31", sourceName: "PMS Statement" },
  ], "2025-12-31"));
  assert.throws(() => assertPmsStatementDateAvailable([
    { asOfDate: "2025-12-31", sourceName: "PMS Statement" },
  ], "2025-12-31"), (error: any) =>
    error.status === 409
    && error.code === "PMS_STATEMENT_DATE_EXISTS"
    && /no cash flows were added/.test(error.message));
});
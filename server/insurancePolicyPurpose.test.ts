import assert from "node:assert/strict";
import test from "node:test";
import { insuranceInvestmentValue, resolvedInsuranceCategory, resolvedInsurancePurpose } from "@shared/insurance-policy";

test("explicit purpose overrides legacy value inference", () => {
  assert.equal(resolvedInsurancePurpose({ purpose: "PROTECTION", fundValue: 5_000_000 }), "PROTECTION");
  assert.equal(insuranceInvestmentValue({ purpose: "PROTECTION", fundValue: 5_000_000 }), 0);
  assert.equal(resolvedInsurancePurpose({ purpose: "INVESTMENT", currentValue: 250_000 }), "INVESTMENT");
  assert.equal(insuranceInvestmentValue({ purpose: "INVESTMENT", currentValue: 250_000 }), 250_000);
});

test("legacy positive fund or current values identify investment policies", () => {
  assert.equal(resolvedInsurancePurpose({ fundValue: 125_000 }), "INVESTMENT");
  assert.equal(insuranceInvestmentValue({ fundValue: 125_000 }), 125_000);
  assert.equal(resolvedInsurancePurpose({ currentValue: 90_000 }), "INVESTMENT");
  assert.equal(insuranceInvestmentValue({ currentValue: 90_000 }), 90_000);
  assert.equal(resolvedInsurancePurpose({ currentValue: 0, fundValue: null }), "PROTECTION");
});

test("fund value is authoritative when present and premiums or cover are never inputs", () => {
  assert.equal(insuranceInvestmentValue({ purpose: "INVESTMENT", fundValue: 300_000, currentValue: 275_000 }), 300_000);
  assert.equal(insuranceInvestmentValue({ purpose: "INVESTMENT", fundValue: 0, currentValue: 275_000 }), 275_000);
});

test("explicit categories win and legacy protection categories are inferred conservatively", () => {
  assert.equal(resolvedInsuranceCategory({ category: "HOME", policyName: "Car cover" }), "HOME");
  assert.equal(resolvedInsuranceCategory({ policyName: "Family mediclaim" }), "MEDICLAIM");
  assert.equal(resolvedInsuranceCategory({ description: "Vehicle registration MH01AB1234" }), "CARS");
  assert.equal(resolvedInsuranceCategory({ policyType: "Overseas travel cover" }), "TRAVEL");
  assert.equal(resolvedInsuranceCategory({ policyName: "Personal accident" }), "OTHER");
});
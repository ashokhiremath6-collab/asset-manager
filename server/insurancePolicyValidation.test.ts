import assert from "node:assert/strict";
test("premium and cover currencies validate independently and legacy requests default to INR", () => {
  assert.equal(insurancePolicyValidationError({ premiumCurrency: "INR", sumInsuredCurrency: "USD" }), null);
  assert.equal(insurancePolicyValidationError({ premiumCurrency: "USD", sumInsuredCurrency: "INR" }), null);
  assert.equal(insurancePolicyValidationError({}), null);
  for (const invalid of ["AUD", "", null, 123]) {
    assert.ok(insurancePolicyValidationError({ premiumCurrency: invalid }));
    assert.ok(insurancePolicyValidationError({ sumInsuredCurrency: invalid }));
  }
});
import test from "node:test";
import {
  detectedInsuranceDocumentMime,
  insurancePolicyCreateValidationError,
  insurancePolicyValidationError,
} from "./insurance-policy-validation";
import { totalInsurancePremiumPaid } from "@shared/insurance-premium";

test("confirmed paid years calculate total separately from annual premium", () => {
  assert.equal(totalInsurancePremiumPaid(100_000, 5), 500_000);
  assert.equal(totalInsurancePremiumPaid(100_000, 1), 100_000);
  assert.equal(totalInsurancePremiumPaid(100_000, null), null);
  assert.equal(totalInsurancePremiumPaid(100_000, 0), null);
  assert.equal(totalInsurancePremiumPaid(100_000, 1.5), null);
  assert.equal(insurancePolicyValidationError({ premiumPaidYears: 5 }), null);
  assert.equal(insurancePolicyValidationError({ premiumPaidYears: 1.5 }), "premiumPaidYears must be a whole number between 1 and 150");
  assert.equal(insurancePolicyValidationError({ premiumPaidYears: "5" }), "premiumPaidYears must be a whole number between 1 and 150");
});

test("insurance policy dates require valid ISO values and an ordered range", () => {
  assert.equal(insurancePolicyValidationError({ startDate: "2025-02-29" }), "Start date must be a valid YYYY-MM-DD date");
  assert.equal(
    insurancePolicyValidationError({ startDate: "2025-03-02", endDate: "2025-03-01" }),
    "Policy end date must be on or after start date",
  );
  assert.equal(insurancePolicyValidationError({ startDate: "2025-03-01", endDate: "2025-03-01" }), null);
});

test("insurance policy amounts must be finite and nonnegative", () => {
  assert.equal(insurancePolicyValidationError({ premiumAmount: -1 }), "premiumAmount must be a nonnegative number");
  assert.equal(insurancePolicyValidationError({ sumAssured: Number.POSITIVE_INFINITY }), "sumAssured must be a nonnegative number");
  assert.equal(insurancePolicyValidationError({ currentValue: 0 }), null);
  assert.equal(
    insurancePolicyValidationError({ purpose: "INVESTMENT", currentValue: null, fundValue: null }),
    "Current fund or surrender value is required for an investment policy",
  );
  assert.equal(insurancePolicyValidationError({ purpose: "INVESTMENT", currentValue: 0, fundValue: null }), null);
  assert.equal(insurancePolicyValidationError({ category: "BOAT" }), "category must be CARS, HOME, MEDICLAIM, TRAVEL, or OTHER");
  assert.equal(insurancePolicyValidationError({ category: "TRAVEL" }), null);
});

test("new policy records require complete cover details", () => {
  const complete = {
    policyName: "Home cover",
    policyNumber: "P-1",
    insurer: "Example Insurer",
    description: "Primary residence",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    premiumAmount: 12000,
    sumAssured: 5000000,
    purpose: "PROTECTION",
  };
  assert.equal(insurancePolicyCreateValidationError(complete), null);
  assert.equal(insurancePolicyCreateValidationError({ ...complete, insurer: "" }), "Insurer is required");
  assert.equal(insurancePolicyCreateValidationError({ ...complete, premiumAmount: null }), "Annual premium paid is required");
  assert.equal(insurancePolicyCreateValidationError({ ...complete, purpose: null }), "Policy purpose is required");
  assert.equal(
    insurancePolicyCreateValidationError({ ...complete, purpose: "INVESTMENT" }),
    "Current fund or surrender value is required for an investment policy",
  );
  assert.equal(insurancePolicyCreateValidationError({ ...complete, purpose: "INVESTMENT", fundValue: 0 }), null);
});

test("insurance document detection checks bytes rather than claimed type", () => {
  assert.equal(detectedInsuranceDocumentMime(Buffer.from("%PDF-1.7\n")), "application/pdf");
  assert.equal(detectedInsuranceDocumentMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(detectedInsuranceDocumentMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
  assert.equal(detectedInsuranceDocumentMime(Buffer.from("RIFF0000WEBP")), "image/webp");
  assert.equal(detectedInsuranceDocumentMime(Buffer.from("not really an image")), null);
});
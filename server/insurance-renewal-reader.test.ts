import test from "node:test";
import assert from "node:assert/strict";
import { validateInsuranceRenewalPreview } from "./insurance-renewal-reader";

const preview = () => ({
  documentKind: "renewal_policy",
  previousPolicyNumber: "OLD-1",
  insuredName: "Synthetic insured",
  fields: {
    policyNumber: "NEW-1", insurer: "Synthetic insurer",
    description: "Car XYZ123", startDate: "2026-10-21", endDate: "2027-10-20",
    premiumAmount: 12001.25, premiumCurrency: "INR",
    sumAssured: 500000, sumInsuredCurrency: "USD",
  },
  warnings: [],
});

test("renewal suggestions preserve explicit dates, zero and separate native currencies", () => {
  const raw = preview();
  raw.fields.premiumAmount = 0;
  const read = validateInsuranceRenewalPreview(raw);
  assert.equal(read.fields.premiumAmount, 0);
  assert.equal(read.fields.sumInsuredCurrency, "USD");
  assert.equal(read.fields.startDate, "2026-10-21");
  assert.equal(read.previousPolicyNumber, "OLD-1");
});

test("renewal notices and unknown documents never prefill issued cover", () => {
  for (const documentKind of ["renewal_notice", "unknown"]) {
    const read = validateInsuranceRenewalPreview({ ...preview(), documentKind });
    assert.ok(Object.values(read.fields).every(value => value === null));
    assert.ok(read.warnings.some(value => /not recognised as an issued policy/.test(value)));
  }
});

test("invalid dates, reversed periods, currency guessing, amounts and extra model fields are rejected", () => {
  const raw = preview();
  for (const fields of [
    { ...raw.fields, startDate: "2026-02-30" },
    { ...raw.fields, startDate: "27-10-2026" },
    { ...raw.fields, endDate: "2025-01-01" },
    { ...raw.fields, premiumAmount: -1 },
    { ...raw.fields, premiumAmount: "12,001" },
    { ...raw.fields, premiumCurrency: "EUR" },
    { ...raw.fields, entityId: "model-must-not-choose-owner" },
  ]) {
    assert.throws(() => validateInsuranceRenewalPreview({ ...raw, fields }));
  }
});

test("missing evidence stays null and does not infer a renewal date from issue/upload date", () => {
  const raw = preview();
  const read = validateInsuranceRenewalPreview({
    ...raw, fields: { ...raw.fields, startDate: null, endDate: null, premiumAmount: null },
  });
  assert.equal(read.fields.startDate, null);
  assert.equal(read.fields.endDate, null);
  assert.equal(read.fields.premiumAmount, null);
  assert.ok(read.warnings.some(value => /cover dates/.test(value)));
});

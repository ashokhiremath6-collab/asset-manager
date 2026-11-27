import test from "node:test";
import assert from "node:assert/strict";
import { savePrivateEquityFund } from "../client/src/lib/save-private-equity-fund";
import { effectivePrivateEquityMultiples } from "../shared/private-equity-metrics";
import { applyHoldingCorrectionOverlay, validateHoldingChanges } from "./holding-corrections";

const original = {
  fundName: "Existing fund", calledCapital: 5343354, committedCapital: null,
  nav: 15933127, distributions: null, investmentDate: null, irr: 13.9,
};
const proposed = { ...original, committedCapital: 10000000, calledCapital: 10000000,
  nav: 3745000, distributions: 19304520, investmentDate: "2016-06-30" };
const review = { version: 4, editableFields: Object.keys(proposed), effectiveValues: original, sourceKind: "IMPORTED" };

test("imported PE edit sends one delta-only audited correction with the reviewed version", async () => {
  const calls: any[] = [];
  await savePrivateEquityFund(async (path, options) => {
    calls.push({ path, options });
    return options ? { saved: true } : review;
  }, "fund", proposed, original);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].path, "/holding-corrections/private_equity/fund");
  assert.equal(calls[1].options.method, "POST");
  const body = JSON.parse(calls[1].options.body);
  assert.equal(body.expectedVersion, 4);
  assert.equal(body.changes.nav, 3745000);
  assert.equal(body.changes.calledCapital, 10000000);
  assert.equal("irr" in body.changes, false);
  assert.equal("fundName" in body.changes, false);
});

test("concurrent change in an edited field is not silently overwritten", async () => {
  let calls = 0;
  await assert.rejects(savePrivateEquityFund(async () => {
    calls++;
    return { ...review, effectiveValues: { ...original, nav: 99 } };
  }, "fund", proposed, original), /changed after this form/);
  assert.equal(calls, 1);
});

test("unrelated concurrent changes survive a delta-only correction", async () => {
  let submitted: any;
  await savePrivateEquityFund(async (_path, options) => {
    if (options) submitted = JSON.parse(String(options.body));
    return { ...review, effectiveValues: { ...original, fundName: "New saved name" } };
  }, "fund", proposed, original);
  assert.equal("fundName" in submitted.changes, false);
});

test("failed writes are never retried or sent to the legacy PATCH route", async () => {
  const methods: string[] = [];
  await assert.rejects(savePrivateEquityFund(async (_path, options) => {
    methods.push(options?.method || "GET");
    if (options) throw new Error("Version conflict");
    return review;
  }, "fund", proposed, original), /Version conflict/);
  assert.deepEqual(methods, ["GET", "POST"]);
});

test("unchanged form and equivalent date/number formats do not create corrections", async () => {
  await savePrivateEquityFund(async () => { throw new Error("Unexpected request"); }, "fund",
    { calledCapital: "5343354", investmentDate: "30-06-16" },
    { calledCapital: 5343354, investmentDate: "2016-06-30" });
});

test("unsupported changes fail explicitly instead of being silently dropped", async () => {
  await assert.rejects(savePrivateEquityFund(async () => ({ ...review, editableFields: [] }),
    "fund", proposed, original), /does not yet support/);
});

test("corrected PE multiples use effective balances, not stale imported ratios", () => {
  assert.deepEqual(effectivePrivateEquityMultiples(proposed), {
    dpi: 1.930452, rvpi: 0.3745, tvpi: 2.304952,
  });
  assert.deepEqual(effectivePrivateEquityMultiples({ calledCapital: 100, nav: 50 }), {
    dpi: null, rvpi: 0.5, tvpi: null,
  });
  assert.deepEqual(effectivePrivateEquityMultiples({ calledCapital: 0 }), {
    dpi: null, rvpi: null, tvpi: null,
  });
});

test("the server overlays corrected balances and ratios while retaining source and reported return", () => {
  const source = { ...original, dpi: 0, rvpi: 2.98, tvpi: 2.98 };
  const effective = applyHoldingCorrectionOverlay(source, [{ afterValues: proposed }], "private_equity");
  assert.equal(source.nav, 15933127);
  assert.equal(effective.nav, 3745000);
  assert.equal(effective.tvpi, 2.304952);
  assert.equal(effective.irr, 13.9);
  assert.equal(applyHoldingCorrectionOverlay(source, [{ afterValues: { notes: "New note" } }], "private_equity").tvpi, 2.98);
});

test("reported PE return corrections accept finite signed numbers, not strings", () => {
  assert.deepEqual(validateHoldingChanges(["irr"], { irr: -2.5 }), { irr: -2.5 });
  assert.throws(() => validateHoldingChanges(["irr"], { irr: "13.9" }), /number/);
  assert.throws(() => validateHoldingChanges(["irr"], { irr: Number.NaN }), /finite/);
});

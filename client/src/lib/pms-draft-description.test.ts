import { strict as assert } from "node:assert";
import { test } from "node:test";
import { pmsDraftDescription } from "./pms-draft-description";

const portfolios = [{ id: "p", name: "Test PMS", entityId: "e", currency: "INR" }];
const entities = [{ id: "e", name: "Test owner" }];

test("describes the applied statement, including zero values, reported return and actual flow counts", () => {
  const draft = { status: "APPLIED", appliedResult: {
    portfolioId: "p", snapshotId: "s", asOfDate: "2026-09-30", currentValue: 0,
    irrPct: 0, flowsAdded: 2, flowsSkipped: 1,
  } };
  const before = JSON.stringify(draft);
  const text = pmsDraftDescription(draft, portfolios, entities).join("\n");
  assert.match(text, /Test PMS · Test owner/);
  assert.match(text, /Saved valuation: INR 0/);
  assert.match(text, /XIRR: 0.00%/);
  assert.match(text, /entries added: 2 · Already recorded, not added again: 1/);
  assert.match(text, /reference: s/);
  assert.equal(JSON.stringify(draft), before);
});

test("legacy receipts show only saved evidence, not guessed financial changes", () => {
  const text = pmsDraftDescription({ status: "APPLIED", appliedResult: {
    portfolioId: "p", asOfDate: "2026-09-30", currentValue: 123456,
  } }, portfolios, entities).join("\n");
  assert.match(text, /INR 1,23,456/);
  assert.match(text, /Cash-flow changes: not recorded/);
  assert.doesNotMatch(text, /XIRR:/);
  const missing = pmsDraftDescription({ status: "APPLIED" }, [], []).join("\n");
  assert.match(missing, /Saved valuation: Not recorded/);
  assert.doesNotMatch(missing, /INR|undefined|NaN/);
});

test("unapplied drafts never claim a valuation or transaction was saved", () => {
  const text = pmsDraftDescription({ status: "NEEDS_REVIEW", appliedResult: {
    currentValue: 100, flowsAdded: 10,
  } }, portfolios, entities).join("\n");
  assert.match(text, /Awaiting review/);
  assert.doesNotMatch(text, /Saved valuation|entries added/);
});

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

test("review cards explain every saved issue once and tell the user what to do", () => {
  const opening = "No explicitly labelled initial investment found. Existing capital will be preserved; an unknown opening amount stays unavailable.";
  const flow = "1 cash-flow rows need extraction review. The saved history must not be treated as complete.";
  const draft = { status: "NEEDS_REVIEW", issues: [opening, flow, ` ${flow} `, ""] };
  const before = JSON.stringify(draft);
  const lines = pmsDraftDescription(draft, portfolios, entities);
  assert.ok(lines.includes(`Review reason: ${opening}`));
  assert.equal(lines.filter(line => line === `Review reason: ${flow}`).length, 1);
  assert.match(lines.join("\n"), /Select this draft to compare the original statement/);
  assert.equal(JSON.stringify(draft), before);
  assert.doesNotMatch(pmsDraftDescription({ status: "APPLIED", issues: [flow] }, [], []).join("\n"), /Review reason/);
});

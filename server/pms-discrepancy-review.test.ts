import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyPmsStatement, pmsStatementReviewIssues } from "./pms-statement-semantics";
import { submitReviewedPmsStatement } from "../client/src/lib/pms-statement-submit";

test("numerical report differences are reviewable without changing the original evidence", () => {
  const evidence = classifyPmsStatement({ statementKind: "holdings", holdingsCost: 100000, unrealizedGain: 20000 });
  const before = structuredClone(evidence);
  const issues = pmsStatementReviewIssues(evidence, 125000);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].code, "STATEMENT_VALUATION_DISCREPANCY");
  assert.match(issues[0].message, /1,20,000/);
  assert.match(issues[0].message, /1,25,000/);
  assert.match(issues[0].message, /5,000/);
  assert.deepEqual(evidence, before);
  assert.deepEqual(pmsStatementReviewIssues(evidence, 120000), []);
  assert.throws(() => pmsStatementReviewIssues(evidence, NaN), /valid complete/);
  assert.throws(() => pmsStatementReviewIssues(evidence, -1), /valid complete/);
});

test("missing non-essential components and manager-name uncertainty are explicit review warnings", () => {
  const evidence = classifyPmsStatement({ statementKind: "holdings" });
  evidence.reportWarnings = ["The extracted manager differs from the selected manager."];
  const issues = pmsStatementReviewIssues(evidence, 125000);
  assert.equal(issues.length, 2);
  assert.match(issues[0].message, /Missing components will remain unavailable/);
  assert.equal(issues[1].code, "STATEMENT_REPORT_WARNING");
});

test("all PMS upload screens share explicit confirmation, cancellation and no automatic retry on hard failures", async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  let accepted = true, calls = 0, confirmations = 0;
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    confirm: (message: string) => { confirmations++; assert.match(message, /marked as reviewed, not erased/); return accepted; },
    prompt: () => { throw new Error("No additional administrative explanation should be required."); },
  } });
  try {
    globalThis.fetch = async (_url, init) => {
      calls++;
      const form = init?.body as FormData;
      if (calls === 1) return Response.json({
        code: "PMS_CONTINUITY_REVIEW_REQUIRED", token: "signed-review",
        issues: [{ message: "Closing value differs by ₹5,000." }],
      }, { status: 409 });
      assert.equal(form.get("continuityToken"), "signed-review");
      assert.match(String(form.get("continuityReason")), /User explicitly confirmed/);
      return Response.json({ saved: true });
    };
    assert.deepEqual(await submitReviewedPmsStatement("/test", new FormData()), { saved: true });
    assert.equal(calls, 2); assert.equal(confirmations, 1);
    calls = 0; accepted = false;
    await assert.rejects(() => submitReviewedPmsStatement("/test", new FormData()), /not saved/);
    assert.equal(calls, 1, "cancel does not resubmit a financial write");
    calls = 0;
    globalThis.fetch = async () => { calls++; return Response.json({ message: "Protected history cannot be overwritten." }, { status: 422 }); };
    await assert.rejects(() => submitReviewedPmsStatement("/test", new FormData()), /Protected history/);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

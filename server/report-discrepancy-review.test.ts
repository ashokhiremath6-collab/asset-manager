import assert from "node:assert/strict";
import test from "node:test";
import { ReportDiscrepancyReviewRequired, reviewReportDiscrepancies } from "./report-discrepancy-review";
import { submitWithDiscrepancyReview } from "../client/src/lib/report-discrepancy-submit";

test("report confirmation is scoped to actor, owner, source, figures, issues and current state", () => {
  const input = { tenantId: "tenant", actorId: "editor", kind: "bank-history",
    evidence: { hash: "file", entityId: "owner", closing: "125.00" },
    state: { version: 3 }, issues: ["Calculated 120.00, printed 125.00; difference 5.00."] };
  let token = "";
  assert.throws(() => reviewReportDiscrepancies(input), error => {
    assert.ok(error instanceof ReportDiscrepancyReviewRequired);
    token = error.token; return true;
  });
  const confirmed = { ...input, token, acknowledged: true };
  const audit = reviewReportDiscrepancies(confirmed)!;
  assert.equal(audit.status, "confirmed_with_warnings");
  assert.equal(audit.actorId, "editor");
  assert.ok(audit.confirmedAt);
  for (const change of [
    { actorId: "viewer" }, { tenantId: "other" }, { evidence: { ...input.evidence, entityId: "other" } },
    { evidence: { ...input.evidence, closing: "126.00" } }, { evidence: { ...input.evidence, hash: "changed" } },
    { state: { version: 4 } }, { issues: ["Different discrepancy"] }, { token: "tampered" }, { acknowledged: false },
  ]) assert.throws(() => reviewReportDiscrepancies({ ...confirmed, ...change }), ReportDiscrepancyReviewRequired);
  assert.equal(reviewReportDiscrepancies({ ...input, issues: [] }), undefined);
});

test("client never resubmits a challenged report without explicit confirmation", async () => {
  const original = (globalThis as any).window;
  let calls = 0, accept = false;
  (globalThis as any).window = { confirm: () => accept };
  const send = async (review?: { discrepancyToken: string; acknowledgeDiscrepancies: true }) => {
    calls++;
    return review ? Response.json({ saved: true }) : Response.json({
      code: "REPORT_DISCREPANCY_REVIEW_REQUIRED", issues: ["Difference 5.00"], token: "signed",
    }, { status: 409 });
  };
  try {
    await assert.rejects(submitWithDiscrepancyReview(send), /not saved/);
    assert.equal(calls, 1);
    accept = true; calls = 0;
    assert.equal((await submitWithDiscrepancyReview(send)).saved, true);
    assert.equal(calls, 2);
    calls = 0;
    await assert.rejects(submitWithDiscrepancyReview(async () => {
      calls++; return Response.json({ message: "Wrong owner" }, { status: 422 });
    }), /Wrong owner/);
    assert.equal(calls, 1);
  } finally { (globalThis as any).window = original; }
});

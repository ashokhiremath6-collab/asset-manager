import { test } from "node:test";
import assert from "node:assert/strict";
import { pmsHistoryNotices } from "../shared/pms-history-notices";

const matched = "3 statement contribution(s) already recorded manually were counted once. Exact amounts matched within three calendar days; actual manual transfer dates and original statement evidence were retained.";

test("successful matching is informational, not a correction request", () => {
  const result = pmsHistoryNotices([matched]);
  assert.equal(result.needsReview, false);
  assert.equal(result.issues.length, 0);
  assert.match(result.matched[0], /3 statement contributions matched/);
  assert.match(result.matched[0], /counted once/);
});

test("real issues remain actionable even alongside successful matches", () => {
  const result = pmsHistoryNotices([matched, "Opening date conflicts with statement"]);
  assert.equal(result.needsReview, true);
  assert.deepEqual(result.issues, ["Opening date conflicts with statement"]);
  assert.equal(result.matched.length, 1);
  assert.equal(pmsHistoryNotices([matched], "Missing investment history").needsReview, true);
});

test("unknown notices are never silently treated as harmless", () => {
  assert.equal(pmsHistoryNotices(["Unrecognised warning"]).needsReview, true);
  assert.equal(pmsHistoryNotices().needsReview, false);
});

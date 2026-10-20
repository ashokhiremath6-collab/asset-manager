import assert from "node:assert/strict";
import test from "node:test";
import { INSIGHT_COMPLETION_OPTIONS, InsightResultError, validateInsightResult } from "./ai-insight-result";

test("only completed non-empty analyses can be saved", () => {
  assert.equal(validateInsightResult("## Portfolio review\nAnalysis.", "stop"), "## Portfolio review\nAnalysis.");
  for (const content of ["", " \n\t"]) {
    assert.throws(() => validateInsightResult(content, "stop"), /No analysis was returned/);
    assert.throws(() => validateInsightResult(content, "length"), /No analysis was returned/);
  }
  for (const reason of ["length", "content_filter", null]) {
    assert.throws(() => validateInsightResult("Partial text", reason), /did not finish/);
  }
  assert.throws(() => validateInsightResult("", "length"), InsightResultError);
  assert.equal(INSIGHT_COMPLETION_OPTIONS.reasoning_effort, "minimal");
  assert.equal(INSIGHT_COMPLETION_OPTIONS.max_completion_tokens, 8192);
});

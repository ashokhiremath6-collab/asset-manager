import assert from "node:assert/strict";
import test from "node:test";
import { validateInsightResult } from "./ai-insight-result";

test("only completed non-empty analyses can be saved", () => {
  assert.equal(validateInsightResult("## Portfolio review\nAnalysis.", "stop"), "## Portfolio review\nAnalysis.");
  for (const content of ["", " \n\t"]) {
    assert.throws(() => validateInsightResult(content, "stop"), /No analysis was returned/);
    assert.throws(() => validateInsightResult(content, "length"), /No analysis was returned/);
  }
  for (const reason of ["length", "content_filter", null]) {
    assert.throws(() => validateInsightResult("Partial text", reason), /did not finish/);
  }
});

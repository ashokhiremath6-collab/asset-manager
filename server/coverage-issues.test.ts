import assert from "node:assert/strict";
import test from "node:test";
import { buildCoverageIssues } from "@shared/coverage-issues";

test("repeated identifier failures become one grouped remediation issue", () => {
  const rows = Array.from({ length: 100 }, (_, index) => ({
    key: `holding:${index}`,
    name: `Holding ${index}`,
    assetClass: "MUTUAL_FUND",
    status: "unavailable",
    reasons: [`Holding ${index}: the statement is old and has no exact identifier for repricing`],
  }));
  const issues = buildCoverageIssues(rows);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].code, "IDENTIFIER_REQUIRED");
  assert.equal(issues[0].count, 100);
  assert.equal(issues[0].affectedKeys.length, 100);
  assert.equal(issues[0].summary, "Resolve 100 instrument identities");
});

test("PMS statements and dated register valuations get distinct actions", () => {
  const issues = buildCoverageIssues([
    {
      key: "pms:1",
      name: "PMS One",
      assetClass: "PMS",
      status: "unavailable",
      reasons: ["PMS One: no PMS statement within 60 days before 2026-06-30"],
    },
    {
      key: "property:1",
      name: "Home",
      assetClass: "REAL_ESTATE",
      status: "unavailable",
      reasons: ["Home requires exact dated valuation evidence at both boundaries."],
    },
  ]);
  assert.deepEqual(issues.map((issue) => issue.action).sort(), [
    "ADD_DATED_VALUATIONS",
    "IMPORT_PMS_STATEMENTS",
  ]);
});
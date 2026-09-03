import assert from "node:assert/strict";
import test from "node:test";
import { dbsStatementReportingTotalsMatch } from "../shared/dbs-statement-totals";

test("accepts DBS section totals only when they cover printed Total Asset", () => {
  assert.equal(dbsStatementReportingTotalsMatch({
    reportingTotal: 1807739.75,
    groups: [
      { reportingTotal: 18251.67 },
      { reportingTotal: 1358851.63 },
      { reportingTotal: 258962.43 },
      { reportingTotal: 73279.87 },
      { reportingTotal: 98394.15 },
    ],
  }), true);
});

test("fails closed when DBS totals are absent or do not add up", () => {
  assert.equal(dbsStatementReportingTotalsMatch({
    groups: [{ reportingTotal: 100 }],
  }), false);
  assert.equal(dbsStatementReportingTotalsMatch({
    reportingTotal: 120,
    groups: [{ reportingTotal: 100 }],
  }), false);
  assert.equal(dbsStatementReportingTotalsMatch({
    reportingTotal: 100,
    groups: [{ reportingTotal: undefined }],
  }), false);
});
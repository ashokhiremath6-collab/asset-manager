import test from "node:test";
import assert from "node:assert/strict";
import { assessPmsEvidence } from "./pms-evidence-status";

test("PMS evidence uses the latest explicit statement on or before the boundary", () => {
  const result = assessPmsEvidence([
    { asOfDate: "2026-05-31", totalValue: 100 },
    { asOfDate: "2026-06-30", totalValue: 110 },
    { asOfDate: "2026-07-31", totalValue: 120 },
  ], "2026-07-15");

  assert.equal(result.status, "RECONCILED");
  assert.equal(result.evidenceDate, "2026-06-30");
  assert.equal(result.ageDays, 15);
});

test("PMS evidence applies the existing 60-day reporting lag", () => {
  assert.equal(assessPmsEvidence([
    { asOfDate: "2026-05-02", totalValue: 100 },
  ], "2026-07-01").status, "RECONCILED");

  const stale = assessPmsEvidence([
    { asOfDate: "2026-05-01", totalValue: 100 },
  ], "2026-07-01");
  assert.equal(stale.status, "EVIDENCE_NEEDED");
  assert.match(stale.reason, /60-day/);
});

test("PMS evidence never uses future statements or timestamps as historical evidence", () => {
  const result = assessPmsEvidence([
    { asOfDate: "2026-08-31", totalValue: 125 },
  ], "2026-07-31");

  assert.equal(result.status, "EVIDENCE_NEEDED");
  assert.equal(result.evidenceDate, null);
});

test("conflicting explicit values on the selected statement date are discrepancies", () => {
  const result = assessPmsEvidence([
    { asOfDate: "2026-06-30", totalValue: 100 },
    { asOfDate: "30-Jun-2026", totalValue: 101 },
    { asOfDate: "2026-05-31", totalValue: 90 },
  ], "2026-07-15");

  assert.equal(result.status, "DISCREPANCIES");
  assert.equal(result.evidenceDate, "2026-06-30");
});
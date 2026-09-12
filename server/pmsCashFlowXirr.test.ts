import assert from "node:assert/strict";
import test from "node:test";
import { calculateXIRR } from "@shared/xirr";

test("a later misclassified receipt cannot replace the saved opening investment", () => {
  const result = calculatePmsXirrComparison({
    flows: [{ date: "2026-08-01", amount: 156007.5, type: "INVESTMENT" }],
    currentValue: 6473544, terminalDate: "2026-08-04",
    expectedOpeningDate: "2026-05-25", includeCashFlows: true,
    reportedXirrPct: 25.33,
  });
  assert.equal(result.missingOpeningInvestment, true);
  assert.equal(result.calculatedXirr, null);
  assert.equal(result.calculatedPostTaxXirr, null);
  assert.deepEqual(result.xirrCashFlows, []);
  assert.ok(Math.abs(result.reportedXirr! - 0.2533) < 1e-12);
});

test("correcting a distribution still requires the opening investment; full history calculates", () => {
  const distribution = { date: "2026-08-01", amount: 156007.5, type: "DISTRIBUTION" };
  const base = { currentValue: 6473544, terminalDate: "2026-08-04", expectedOpeningDate: "2026-05-25" };
  assert.equal(calculatePmsXirrComparison({ ...base, flows: [distribution] }).missingOpeningInvestment, true);
  const result = calculatePmsXirrComparison({
    ...base, flows: [{ date: "2026-05-25", amount: 6195338, type: "INVESTMENT" }, distribution],
  });
  assert.equal(result.missingOpeningInvestment, false);
  assert.ok(result.calculatedPostTaxXirr != null && result.calculatedPostTaxXirr > 0 && result.calculatedPostTaxXirr < 1);
  assert.equal(result.totalInvested, 6195338);
  assert.equal(result.totalReturned, 156007.5);
});
import {
  calculatePmsXirrComparison,
  buildPmsFundGroupKey,
  selectReportedPmsXirrPct,
} from "./pms-cash-flow-xirr";

test("PMS calculated XIRR uses every staged investment and withdrawal", () => {
  const result = calculatePmsXirrComparison({
    flows: [
      { date: "2022-01-01", amount: 1_000_000, type: "INVESTMENT" },
      { date: "2023-01-01", amount: 500_000, type: "INVESTMENT" },
      { date: "2024-01-01", amount: 200_000, type: "WITHDRAWAL" },
    ],
    currentValue: 1_700_000,
    terminalDate: "2025-01-01",
    reportedXirrPct: 12,
  });
  const expected = calculateXIRR([
    { date: new Date("2022-01-01T00:00:00Z"), amount: -1_000_000 },
    { date: new Date("2023-01-01T00:00:00Z"), amount: -500_000 },
    { date: new Date("2024-01-01T00:00:00Z"), amount: 200_000 },
    { date: new Date("2025-01-01T00:00:00Z"), amount: 1_700_000 },
  ]);
  assert.ok(result.calculatedXirr != null);
  assert.ok(expected != null);
  assert.ok(Math.abs(result.calculatedXirr - expected) < 1e-10);
  assert.equal(result.reportedXirr, 0.12);
  assert.ok(result.variancePercentagePoints != null);
  assert.equal(result.totalInvested, 1_500_000);
  assert.equal(result.totalReturned, 200_000);
});

test("PMS XIRR excludes flows later than the terminal statement", () => {
  const result = calculatePmsXirrComparison({
    flows: [
      { date: "2024-01-01", amount: 1_000, type: "INVESTMENT" },
      { date: "2025-02-01", amount: 500, type: "INVESTMENT" },
    ],
    currentValue: 1_100,
    terminalDate: "2025-01-01",
  });
  assert.equal(result.includedFlowCount, 1);
  assert.equal(result.afterValuationFlowCount, 1);
  assert.ok(result.calculatedXirr != null);
});

test("a malformed authoritative flow makes calculated XIRR unavailable", () => {
  const result = calculatePmsXirrComparison({
    flows: [
      { date: "2024-01-01", amount: 1_000, type: "INVESTMENT" },
      { date: "not-a-date", amount: 100, type: "WITHDRAWAL" },
    ],
    currentValue: 1_100,
    terminalDate: "2025-01-01",
  });
  assert.equal(result.invalidFlowCount, 1);
  assert.equal(result.calculatedXirr, null);
  assert.equal(result.calculatedPostTaxXirr, null);
});

test("PMS pre-tax XIRR uses gross income while post-tax XIRR uses net cash", () => {
  const result = calculatePmsXirrComparison({
    flows: [
      { date: "2024-01-01", amount: 1_000, type: "INVESTMENT" },
      { date: "2024-07-01", amount: 90, grossAmount: 100, withholdingTax: 10, type: "DIVIDEND" },
    ],
    currentValue: 1_050,
    terminalDate: "2025-01-01",
  });
  assert.ok(result.calculatedXirr != null);
  assert.ok(result.calculatedPostTaxXirr != null);
  assert.ok(result.calculatedXirr > result.calculatedPostTaxXirr);
  assert.equal(result.totalTaxPaid, 10);
});

test("reported PMS XIRR uses the explicit statement-level return and never blends line-item returns", () => {
  assert.deepEqual(
    selectReportedPmsXirrPct(null, [
      { currentValue: 300, irr: 10 },
      { currentValue: 100, irr: 20 },
    ]),
    { valuePct: null, source: null },
  );
  assert.deepEqual(
    selectReportedPmsXirrPct(14.2, [
      { currentValue: 300, irr: 10 },
      { currentValue: 100, irr: 20 },
    ]),
    { valuePct: 14.2, source: "SNAPSHOT_SINCE_INCEPTION" },
  );
  assert.deepEqual(
    selectReportedPmsXirrPct(14.2, [
      { currentValue: 400, irr: 13.4, rawRowJson: { isPmsMandate: true } },
    ]),
    { valuePct: 13.4, source: "STATEMENT_XIRR" },
  );
  assert.deepEqual(
    selectReportedPmsXirrPct(14.2, []),
    { valuePct: 14.2, source: "SNAPSHOT_SINCE_INCEPTION" },
  );
});

test("a correction supersedes the original PMS cash flow", () => {
  const result = calculatePmsXirrComparison({
    flows: [
      { id: "original", date: "2024-01-01", amount: 1_000, type: "INVESTMENT", entryKind: "ORIGINAL" },
      { id: "correction", supersedesId: "original", date: "2024-01-01", amount: 800, type: "INVESTMENT", entryKind: "CORRECTION" },
    ],
    currentValue: 900,
    terminalDate: "2025-01-01",
  });
  assert.equal(result.totalInvested, 800);
  assert.equal(result.activeFlowCount, 1);
});

test("PMS fund group identity is stable across display whitespace", () => {
  assert.equal(
    buildPmsFundGroupKey({ name: "  Alpha   PMS ", entityId: "entity-1", currency: "inr" }),
    "ALPHA PMS::entity-1::INR",
  );
});
import test from "node:test";
import assert from "node:assert/strict";
import { activeCashFlows, calculatePmsXirrComparison } from "./pms-cash-flow-xirr";
import { dedupeCapitalFlows } from "./pms-capital-flows";
import { calculatePmsStatementPerformance } from "./pms-statement-performance";

const crore = 1e7;
const manual = (id: string, date: string, amount: number, extra = {}) => ({
  id, date, amount, type: "INVESTMENT", sourceType: "MANUAL", entryKind: "ORIGINAL",
  portfolioId: "fund", entityId: "owner", tenantId: "tenant", currency: "INR", fundGroupKey: "FUND::owner::INR", ...extra,
});
const statement = (id: string, date: string, amount: number, extra = {}) =>
  manual(id, date, amount, { sourceType: "STATEMENT", ...extra });
const fixture = () => [
  manual("old", "2025-04-16", 1.8 * crore),
  manual("initial", "2026-01-28", 4.5 * crore, { entryKind: "CORRECTION", supersedesId: "old" }),
  manual("april", "2026-04-17", 1.5 * crore),
  manual("june", "2026-06-24", 3 * crore),
  manual("august", "2026-08-25", 3 * crore, { type: "CONTRIBUTION", fundGroupKey: "FUND" }),
  manual("september", "2026-09-16", 4 * crore),
  statement("s-initial", "2026-01-29", 4.5 * crore),
  statement("s-august", "2026-08-28", 3 * crore),
  statement("s-september", "2026-09-17", 4 * crore),
  statement("return", "2026-09-30", 7948.28, { type: "WITHDRAWAL" }),
];

test("27.5 crore becomes 16 crore once; correction chains, manual dates and statement evidence survive", () => {
  const source = fixture();
  const active = activeCashFlows(source, true);
  const result = calculatePmsXirrComparison({ flows: active, currentValue: 208541198.38,
    terminalDate: "2026-09-30", expectedOpeningDate: "2026-01-28" });
  assert.equal(result.totalInvested, 16 * crore);
  assert.equal(result.recordedTotalInvested, 16 * crore);
  assert.equal(result.totalReturned, 7948.28);
  assert.equal(result.absoluteGain, 208541198.38 + 7948.28 - 16 * crore);
  assert.ok(result.calculatedXirr != null);
  assert.deepEqual(active.filter(flow => ["INVESTMENT", "CONTRIBUTION"].includes(flow.type)).map(flow => flow.date),
    ["2026-01-28", "2026-04-17", "2026-06-24", "2026-08-25", "2026-09-16"]);
  assert.equal(active.flatMap(flow => (flow as any).duplicateStatementFlows || []).length, 3);
  assert.equal(source.length, 10, "historical originals are not deleted or modified");
  assert.equal((source[1] as any).duplicateStatementFlows, undefined);
});

test("statement imports skip existing contributions despite type aliases and settlement date drift", () => {
  const existing = fixture().filter(flow => flow.sourceType === "MANUAL");
  const incoming = [
    { date: "2026-01-29", amount: 4.5 * crore, type: "INVESTMENT" as const, description: null },
    { date: "2026-08-28", amount: 3 * crore, type: "INVESTMENT" as const, description: null },
    { date: "2026-09-17", amount: 4 * crore, type: "INVESTMENT" as const, description: null },
  ];
  assert.equal(dedupeCapitalFlows(incoming, existing).toInsert.length, 0);
  assert.equal(dedupeCapitalFlows(incoming, fixture()).toInsert.length, 0, "re-import uses original statement dates");
  assert.equal(dedupeCapitalFlows([{ ...incoming[0], date: "2025-04-16", amount: 1.8 * crore }], existing).toInsert.length, 1,
    "a superseded original is not a current contribution");
});

test("repeated real manual transfers, differing references, amount paise, dates and scope never collapse", () => {
  const a = manual("a", "2026-08-25", 3 * crore);
  for (const other of [
    manual("b", "2026-08-26", 3 * crore),
    statement("b", "2026-08-29", 3 * crore),
    statement("b", "2026-08-28", 3 * crore + 0.01),
    statement("b", "2026-08-28", 3 * crore, { currency: "USD" }),
    statement("b", "2026-08-28", 3 * crore, { entityId: "other" }),
    statement("b", "2026-08-28", 3 * crore, { tenantId: "other" }),
    statement("b", "2026-08-28", 3 * crore, { fundGroupKey: "OTHER::owner::INR" }),
  ]) assert.equal(activeCashFlows([a, other], true).length, 2);
  const referenceA = "BANK20260825000000001", referenceB = "BANK20260825000000002";
  assert.equal(activeCashFlows([{ ...a, evidenceReference: referenceA },
    statement("b", a.date, a.amount, { evidenceReference: referenceB })], true).length, 2);
  assert.equal(dedupeCapitalFlows([{ date: a.date, type: "INVESTMENT", amount: a.amount,
    description: `UTR Reference Number: ${referenceB}` }], [{ ...a, evidenceReference: referenceA }]).toInsert.length, 1);
});

test("ambiguous same-amount matches stop import and make performance unavailable", () => {
  const rows = [manual("a", "2026-08-25", crore), manual("b", "2026-08-26", crore),
    statement("s", "2026-08-27", crore)];
  assert.throws(() => dedupeCapitalFlows([{ date: "2026-08-27", amount: crore, type: "INVESTMENT", description: null }],
    rows.slice(0, 2)), /multiple possible manual matches/);
  const result = calculatePmsXirrComparison({ flows: activeCashFlows(rows, true), currentValue: 3 * crore, terminalDate: "2026-09-30" });
  assert.equal(result.calculatedXirr, null);
  assert.match(result.linkageIssue || "", /More than one/);
});

test("generic Alternatives flows are not deduplicated unless explicitly marked as PMS", () => {
  const rows = [manual("a", "2026-08-25", crore), statement("s", "2026-08-26", crore)];
  assert.equal(activeCashFlows(rows).length, 2);
  assert.equal(activeCashFlows(rows.map(row => ({ ...row, pmsLedger: true }))).length, 1);
});

test("the statement calculator reconciles original source-date coverage through matched manual evidence", () => {
  const flows = fixture();
  const extracted = flows.filter(flow => flow.sourceType === "STATEMENT");
  const result = calculatePmsStatementPerformance({ flows, currency: "INR", entityId: "owner",
    purchaseDate: "2026-01-28", reportingFundName: "Xponent test", entries: [{
      latest: { id: "s", asOfDate: "2026-10-01", sourceName: "PMS Statement", totalValue: 208541198.38 },
      holdings: [{ purchaseValue: 12 * crore, rawRowJson: { isPmsMandate: true,
        capitalEvidence: { cashFlowEvidence: { flows: extracted, droppedRows: 0 } } } }],
    }] });
  assert.equal(result.totalInvested, 16 * crore);
  assert.equal(result.missingExtractedFlows, 0);
  assert.equal(result.calculationStatus, "ok");
  assert.equal(result.duplicateStatementFlows.length, 3);
  assert.equal(result.capitalReconciliation.sourceSnapshotCost, 12 * crore);
  assert.equal(result.asOfDate, "2026-09-30");
});

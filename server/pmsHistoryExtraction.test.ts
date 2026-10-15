import { test } from "node:test";
import assert from "node:assert/strict";
import { extractPmsHistoryPages, readPmsExtractionJson } from "./pms-history-extraction";
import { dedupeCapitalFlows } from "./pms-capital-flows";
import { classifyPmsStatement, validatePmsFlowSelection, issuePmsStatementReceipt, verifyPmsStatementReceipt } from "./pms-statement-semantics";
import { calculatePmsStatementPerformance } from "./pms-statement-performance";

const flow = (date: string, type = "INVESTMENT", amount = 100000.25) => ({ date, type, amount, description: "Dated client transfer" });

test("all nine physical pages are reviewed, including late continuation tables", async () => {
  const batches: number[][] = [];
  const result = await extractPmsHistoryPages(9, async (pages, signal) => {
    assert.ok(signal instanceof AbortSignal);
    batches.push(pages);
    return { pages: pages.map(page => ({ page, unreadableRows: 0, rows:
      page === 1 ? [flow("2018-05-31")] : page === 5 ? [flow("2022-03-01")]
        : page === 9 ? [flow("2026-07-15", "WITHDRAWAL", 10000.50)] : [] })) };
  });
  assert.deepEqual(batches, [[1, 2, 3, 4], [5, 6, 7, 8], [9]]);
  assert.equal(result.status, "extracted");
  assert.equal(result.pagesReviewed.length, 9);
  assert.equal(result.flows.length, 3);
  assert.equal(result.flows[2].amount, 10000.50);
  const evidence = { ...classifyPmsStatement({ statementKind: "account_performance" }), cashFlowEvidence: result };
  const saved = validatePmsFlowSelection(evidence, result.flows);
  assert.equal(dedupeCapitalFlows(saved, saved).toInsert.length, 0, "repeated full history is not inserted twice");
  const history = [
    { latest: { asOfDate: "2026-07-31", sourceName: "PMS Statement", totalValue: 250000, rSI: 18.68 },
      holdings: [{ rawRowJson: { capitalEvidence: evidence } }] },
    { latest: { asOfDate: "2026-08-31", sourceName: "PMS Statement", totalValue: 260000.50 }, holdings: [] },
  ];
  const resultXirr = calculatePmsStatementPerformance({ entries: history, flows: saved, purchaseDate: "2018-05-31", currency: "INR" });
  assert.equal(resultXirr.calculationStatus, "ok");
  assert.equal(resultXirr.includedFlowCount, 3);
  assert.equal(resultXirr.currentValue, 260000.50);
  assert.equal(resultXirr.latestReported?.valuePct, 18.68);
  assert.equal(resultXirr.latestReported?.date, "2026-07-31");
});

test("a missing page or repeated page cannot certify complete extraction", async () => {
  for (const pages of [
    [{ page: 1, rows: [], unreadableRows: 0 }],
    [{ page: 1, rows: [], unreadableRows: 0 }, { page: 1, rows: [], unreadableRows: 0 }],
  ]) {
    const result = await extractPmsHistoryPages(2, async () => ({ pages }));
    assert.equal(result.status, "review_required");
    assert.ok(result.droppedRows > 0);
  }
});

test("unreadable and invalid dated rows are recorded as extraction gaps", async () => {
  const result = await extractPmsHistoryPages(1, async () => ({ pages: [
    { page: 1, rows: [flow("2018-05-31"), { date: null, amount: null }, flow("2026-02-31")], unreadableRows: 2 },
  ] }));
  assert.equal(result.status, "review_required");
  assert.equal(result.droppedRows, 4);
  assert.equal(result.flows.length, 1);
});

test("late-page failure retains extracted evidence without claiming complete history", async () => {
  const result = await extractPmsHistoryPages(5, async pages => {
    if (pages[0] === 5) throw new Error("simulated extraction timeout");
    return { pages: pages.map(page => ({ page, rows: page === 1 ? [flow("2018-05-31")] : [], unreadableRows: 0 })) };
  });
  assert.equal(result.flows.length, 1);
  assert.equal(result.pagesReviewed.length, 4);
  assert.equal(result.status, "review_required");
  assert.equal(result.droppedRows, 1);
});

test("zero extracted rows describe extraction coverage, not absence of source history", async () => {
  const result = await extractPmsHistoryPages(1, async () => ({ pages: [{ page: 1, rows: [], unreadableRows: 0 }] }));
  assert.equal(result.status, "no_rows_extracted");
  assert.match(result.issues.join(" "), /does not establish/);
});

test("invalid page counts and an exhausted budget do not attempt partial extraction", async () => {
  const reader = async () => { throw new Error("Must not call"); };
  for (const count of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal((await extractPmsHistoryPages(count, reader)).status, "review_required");
  }
  const result = await extractPmsHistoryPages(1, reader, 0);
  assert.match(result.issues.join(" "), /time limit/);
});

test("37-page history reviews every page without truncating at the former limit", async () => {
  const requested: number[] = [];
  const result = await extractPmsHistoryPages(37, async pages => {
    requested.push(...pages);
    return { pages: pages.map(page => ({
      page, rows: page === 37 ? [flow("2026-09-30", "CONTRIBUTION", 500)] : [], unreadableRows: 0,
    })) };
  });
  assert.deepEqual(requested, Array.from({ length: 37 }, (_, i) => i + 1));
  assert.deepEqual(result.pagesReviewed, requested);
  assert.equal(result.status, "extracted");
  assert.equal(result.flows.length, 1);
  assert.equal(result.flows[0].amount, 500);
});

test("valid-looking JSON with a truncated or refused finish is rejected", () => {
  for (const finish_reason of ["length", "content_filter", null]) {
    assert.throws(() => readPmsExtractionJson({ choices: [{ finish_reason, message: { content: '{"pages":[]}' } }] }));
  }
  assert.deepEqual(readPmsExtractionJson({ choices: [{ finish_reason: "stop", message: { content: '{"pages":[]}' } }] }), { pages: [] });
});

test("receipt-backed selection permits exclusions but rejects changed financial facts", () => {
  const row = flow("2018-05-31");
  const evidence = { ...classifyPmsStatement({ statementKind: "account_performance" }), cashFlowEvidence: {
    flows: [row], droppedRows: 0, status: "extracted", pagesReviewed: [1], pageCount: 1,
  } };
  assert.deepEqual(validatePmsFlowSelection(evidence, []), []);
  assert.equal(validatePmsFlowSelection(evidence, [{ ...row, description: "changed" }])[0].description, row.description);
  for (const changed of [{ ...row, amount: 5 }, { ...row, date: "2020-01-01" }, { ...row, type: "WITHDRAWAL" }, {}])
    assert.throws(() => validatePmsFlowSelection(evidence, [changed]));
  process.env.SESSION_SECRET ||= "synthetic-test-secret";
  const file = Buffer.from("synthetic statement");
  const receipt = issuePmsStatementReceipt(evidence, file, "test-tenant", "test-actor");
  assert.deepEqual(verifyPmsStatementReceipt(receipt, file, "test-tenant", "test-actor").cashFlowEvidence, evidence.cashFlowEvidence);
  assert.throws(() => verifyPmsStatementReceipt(receipt, file, "other-tenant", "test-actor"));
});
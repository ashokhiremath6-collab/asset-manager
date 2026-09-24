import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPmsXirrReview } from "./pms-statement-performance";
import { reviewPmsXirr } from "@shared/pms-xirr-review";

const entry = (date: string, value: number) => ({
  latest: { asOfDate: date, sourceName: "PMS Statement", totalValue: value },
  holdings: [],
});
const evidence = (entries = [entry("2026-01-01", 110)], flows: any[] = [
  { date: "2025-01-01", type: "INVESTMENT", amount: 100 },
]) => buildPmsXirrReview({ entries, flows, purchaseDate: "2025-01-01", currency: "INR" });
const row = (id: string, xirrReview = evidence()) => ({ id, name: id, entityName: "Owner", xirrReview });

test("common dated cash flows calculate a combined XIRR instead of averaging rates", () => {
  const result = reviewPmsXirr([row("a"), row("b", evidence([entry("2026-01-01", 130)]))]);
  assert.ok(Math.abs(result.xirr! - 20) < 0.001);
  assert.equal(result.positions[0].evidence?.xirrCashFlows.length, 2);
  assert.equal(result.positions[0].evidence?.xirrCashFlows[0].amount, -100);
});
test("latest common historical date is used without carrying forward newer values", () => {
  const result = reviewPmsXirr([row("a", evidence([entry("2026-01-01", 110), entry("2026-02-01", 120)])), row("b")]);
  assert.equal(result.date, "2026-01-01");
  assert.equal(result.positions[0].evidence?.currentValue, 110);
  const newer = reviewPmsXirr([row("a", evidence([entry("2026-02-01", 120)])), row("b")]);
  assert.equal(newer.xirr, null);
  assert.match(newer.positions[1].gaps[0], /No saved statement/);
});
test("missing opening and extracted history remain gaps, never reported-return fallbacks", () => {
  const input = entry("2026-01-01", 110);
  const result = reviewPmsXirr([row("missing", evidence([input], []))]);
  assert.equal(result.xirr, null);
  assert.match(result.positions[0].gaps.join(" "), /opening investment/);
  assert.deepEqual(result.positions[0].evidence?.xirrCashFlows, []);
});
test("currencies never combine and selected scope does not pull other positions", () => {
  const usd = evidence().map(e => ({ ...e, calculationCurrency: "USD" }));
  assert.equal(reviewPmsXirr([row("a"), row("usd", usd)]).xirr, null);
  assert.equal(reviewPmsXirr([row("a")]).positions.length, 1);
});
test("later cash movements are excluded and earlier closing values appear only once", () => {
  const result = evidence([entry("2026-01-01", 110), entry("2026-02-01", 115)], [
    { date: "2025-01-01", type: "INVESTMENT", amount: 100 },
    { date: "2026-01-15", type: "INVESTMENT", amount: 5 },
  ]);
  const january = result.find(e => e.date === "2026-01-01")!;
  assert.equal(january.afterValuationFlowCount, 1);
  assert.deepEqual(january.xirrCashFlows.map(f => f.amount), [-100, 110]);
  assert.ok(Math.abs(january.calculatedXirrPct! - 10) < 0.01);
});
test("latest ledger gap remains visible even when target valuation is missing", () => {
  const result = reviewPmsXirr([row("a", evidence([entry("2026-02-01", 110)])), row("b", evidence(undefined, []))]);
  assert.match(result.positions[1].gaps.join(" "), /opening investment/);
});

test("later statements can expose missing earlier flows at a historical boundary", () => {
  const earlier = entry("2026-01-01", 110);
  const later = { ...entry("2026-02-01", 120), holdings: [{ rawRowJson: {
    capitalEvidence: { cashFlowEvidence: { flows: [
      { date: "2025-06-01", type: "INVESTMENT", amount: 10 },
    ] } },
  } }] };
  const january = evidence([earlier, later]).find(e => e.date === "2026-01-01")!;
  assert.equal(january.missingExtractedFlows, 1);
  assert.equal(january.calculationStatus, "incomplete");
  assert.equal(january.calculatedXirrPct, null);
});

test("identical same-day source rows require two saved movements, not one matching key", () => {
  const flow = { date: "2025-01-01", type: "INVESTMENT", amount: 100 };
  const report = { ...entry("2026-01-01", 220), holdings: [{ rawRowJson: {
    capitalEvidence: { cashFlowEvidence: { flows: [flow, flow], droppedRows: 0 } },
  } }] };
  const review = evidence([report], [flow])[0];
  assert.equal(review.missingExtractedFlows, 1);
  assert.equal(review.calculatedXirrPct, null);
  assert.deepEqual(review.xirrCashFlows, []);
});

test("repeated source history is not counted twice, and a duplicate date belongs to one snapshot", () => {
  const flow = { date: "2025-01-01", type: "INVESTMENT", amount: 100 };
  const withEvidence = (id: string, createdAt: string, value: number) => ({
    latest: { id, asOfDate: "2026-01-01", createdAt, sourceName: "PMS Statement", totalValue: value },
    holdings: [{ rawRowJson: { capitalEvidence: { cashFlowEvidence: { flows: [flow] } } } }],
  });
  const result = evidence([
    withEvidence("older", "2026-01-01", 120),
    withEvidence("newer", "2026-01-02", 110),
  ], [flow]);
  assert.equal(result.length, 1);
  assert.equal(result[0].snapshotId, "newer");
  assert.equal(result[0].missingExtractedFlows, 0);
  assert.ok(Math.abs(result[0].calculatedXirrPct! - 10) < 0.01);
});
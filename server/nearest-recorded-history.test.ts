import test from "node:test";
import assert from "node:assert/strict";
import { nearestRecordedHistory } from "./nearest-recorded-history";
import { buildIiflHistory, buildPromoterHistory } from "./promoter-dated-history";
import { buildPrivateEquityHistory } from "./private-equity-dated-history";
import { buildAlternativesHistory } from "./alternatives-dated-history";
import { aggregateStatementPeriodRows } from "@shared/period-report";

const from = "2026-04-03", to = "2026-09-28", today = "2026-10-01";
const mark = (id: string, date: string, amount: any, extra = {}) => ({
  id, assetId: "asset", entityId: "owner", currency: "INR", valuationDate: date, amount, ...extra,
});
const valuations = [mark("opening", "2026-03-31", 100), mark("closing", "2026-09-30", 165)];
const flows = [
  { id: "before", assetId: "asset", entityId: "owner", currency: "INR", date: "2026-03-30", type: "CONTRIBUTION", amount: 999 },
  { id: "inside", assetId: "asset", entityId: "owner", currency: "INR", date: "2026-09-29", type: "CONTRIBUTION", amount: 50 },
  { id: "after", assetId: "asset", entityId: "owner", currency: "INR", date: "2026-10-01", type: "CONTRIBUTION", amount: 999 },
];

for (const [label, engine] of [["IIFL", buildIiflHistory], ["PROMOTER", buildPromoterHistory]] as const) {
  test(`${label} nearest statements own cash-flow window and preserve class identity`, () => {
    const build = (from: string, to: string) => engine({
      from, to, today, holdings: [{ id: "asset", name: label, entityId: "owner", currentValue: 165 }],
      cashFlows: flows, valuations,
    });
    const result = nearestRecordedHistory({ from, to, today, valuations, build });
    const row = result.investments[0];
    assert.equal(row.assetClass, label);
    assert.equal(row.status, "ok");
    assert.equal(row.startValuationDate, "2026-03-31");
    assert.equal(row.endValuationDate, "2026-09-30");
    assert.deepEqual(row.flows, [{ date: "2026-09-29", amount: -50 }]);
    assert.equal(row.gain, 15);
    assert.ok(Number.isFinite(row.irrPct));
    assert.equal(result.from, from);
    assert.equal(result.to, to);
    assert.equal(result.totals[0].irrPct, row.irrPct);
  });
}

function pe(saved = valuations, cashFlows = flows) {
  return nearestRecordedHistory({ from, to, today, valuations: saved,
    build: (from, to) => buildPrivateEquityHistory({
      from, to, today, funds: [{ id: "asset", fundName: "Fund", entityId: "owner", currency: "INR", nav: 165 }],
      valuations: saved, cashFlows, ownerNames: new Map([["owner", "Owner"]]),
    }) });
}

test("private equity supports nearest dates without substituting commitment or cumulative distributions", () => {
  const row = pe().investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.invested, 50);
  assert.equal(row.gain, 15);
  assert.equal(row.startValuationDate, "2026-03-31");
  assert.equal(row.endValuationDate, "2026-09-30");
});

test("missing/same statement, conflicting owner and conflicting amount remain unavailable", () => {
  for (const saved of [
    [], [valuations[0]],
    [...valuations, mark("wrong-owner", "2026-09-30", 165, { entityId: "other" })],
    [...valuations, mark("conflict", "2026-09-30", 999)],
    [...valuations, mark("invalid", "2026-05-31", null)],
  ]) {
    const result = pe(saved);
    assert.equal(result.investments[0].status, "unavailable");
    assert.equal(result.totals[0].irrPct, null);
  }
});

test("reversed valuations are not revived as nearest evidence and future marks are not selected", () => {
  const result = pe([...valuations,
    mark("reversed", "2026-04-03", 999),
    mark("undo", "2026-04-03", 999, { entryKind: "REVERSAL", supersedesId: "reversed" }),
    mark("future", "2026-10-02", 200)]);
  assert.equal(result.investments[0].startValuationDate, "2026-03-31");
  assert.equal(result.investments[0].endValuationDate, "2026-09-30");
});

test("Alternatives uses saved snapshots and linked cash movements, not acquisition cost", () => {
  const snapshots = valuations.map(mark => ({
    id: mark.id, portfolioId: "asset", asOfDate: mark.valuationDate, totalValue: mark.amount,
  }));
  const result = nearestRecordedHistory({ from, to, today, valuations,
    build: (from, to) => buildAlternativesHistory({
      from, to, today, portfolios: [{ id: "asset", name: "Alternative", entityId: "owner", currency: "INR", acquisitionCost: 9999 }],
      snapshots, cashFlows: flows.map(flow => ({ ...flow, portfolioId: "asset" })),
      ownerNames: new Map([["owner", "Owner"]]),
    }) });
  assert.equal(result.investments[0].status, "ok");
  assert.equal(result.investments[0].gain, 15);
  assert.equal(result.investments[0].startValue, 100);
});

test("all statement asset classes pool differing windows and label partial estimates", () => {
  const row = pe().investments[0];
  const other = { ...row, key: "other", endValuationDate: "2026-09-29" };
  for (const assetClass of ["PRIVATE_EQUITY", "ALTERNATIVES", "PROMOTER", "IIFL", "FOREIGN_STOCKS",
    "FIXED_INCOME", "PRIVATE_INVESTMENTS", "INSURANCE_INVESTMENT", "REAL_ESTATE", "PMS"]) {
    const combined = aggregateStatementPeriodRows([row, other], assetClass, "INR", from, to);
    assert.ok(Number.isFinite(combined.irrPct), assetClass);
    assert.equal(combined.statementWindowEstimated, true);
    const partial = aggregateStatementPeriodRows([row, { ...row, status: "unavailable" }], assetClass, "INR", from, to);
    assert.ok(Number.isFinite(partial.irrPct), assetClass);
    assert.equal(partial.complete, false);
    assert.equal(partial.excludedCount, 1);
  }
  assert.equal(aggregateStatementPeriodRows([row, other], "PRIVATE_EQUITY", "INR", from, to, false).irrPct, null);
  assert.equal(aggregateStatementPeriodRows([row, { ...row, key: "other" }], "PRIVATE_EQUITY", "INR", from, to).irrPct, row.irrPct);
});

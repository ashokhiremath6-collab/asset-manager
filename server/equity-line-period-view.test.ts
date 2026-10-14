import test from "node:test";
import assert from "node:assert/strict";
import { buildIiflHistory, buildPromoterHistory } from "./promoter-dated-history";
import { equityLinePeriodSummary } from "../client/src/lib/equity-line-period-view";

const from = "2026-04-01", to = "2026-09-30";
function input(id: string, closing: number, amount = 0) {
  const owner = `${id}-owner`;
  return {
    from, to, today: "2026-10-14",
    holdings: [{ id, name: id, entityId: owner, entityName: owner, currentValue: closing }],
    valuations: [
      { id: `${id}-open`, assetId: id, entityId: owner, currency: "INR", valuationDate: from, amount: "100" },
      { id: `${id}-close`, assetId: id, entityId: owner, currency: "INR", valuationDate: to, amount: String(closing) },
    ],
    cashFlows: amount ? [{ id: `${id}-flow`, assetId: id, entityId: owner, currency: "INR",
      date: "2026-06-01", type: "CONTRIBUTION", amount: String(amount) }] : [],
  };
}

for (const [assetClass, build] of [["IIFL", buildIiflHistory], ["PROMOTER", buildPromoterHistory]] as const) {
  test(`${assetClass} exposes selected period XIRR, actual dates and pooled flows`, () => {
    const first = build(input("first", 170, 50)).investments[0];
    const second = build(input("second", 110)).investments[0];
    assert.equal(first.status, "ok");
    assert.equal(first.startValuationDate, from);
    assert.equal(first.endValuationDate, to);
    assert.ok(Number.isFinite(first.irrPct));
    assert.deepEqual(first.flows, [{ date: "2026-06-01", amount: -50 }]);
    const [total] = equityLinePeriodSummary([first, second], assetClass, from, to);
    assert.equal(total.complete, true);
    assert.equal(total.invested, 50);
    assert.ok(Number.isFinite(total.irrPct));
    assert.notEqual(total.irrPct, (first.irrPct! + second.irrPct!) / 2);
    const [filtered] = equityLinePeriodSummary([second], assetClass, from, to);
    assert.ok(Math.abs(filtered.irrPct! - second.irrPct!) < 1e-8);
  });
  test(`${assetClass} blocks whole-scope returns when a boundary is missing`, () => {
    const data = input("missing", 110);
    data.valuations = data.valuations.filter(mark => mark.valuationDate === to);
    const missing = build(data).investments[0];
    assert.equal(missing.status, "unavailable");
    assert.equal(missing.irrPct, null);
    const valid = build(input("valid", 120)).investments[0];
    const [total] = equityLinePeriodSummary([valid, missing], assetClass, from, to);
    assert.equal(total.complete, false);
    assert.equal(total.excludedCount, 1);
    assert.equal(total.irrPct, null);
  });
}

test("IIFL and promoter period summaries never combine legacy shared-storage classes", () => {
  const iifl = buildIiflHistory(input("iifl", 110)).investments[0];
  const promoter = buildPromoterHistory(input("promoter", 900)).investments[0];
  assert.equal(equityLinePeriodSummary([iifl, promoter], "IIFL", from, to)[0].endValue, 110);
  assert.equal(equityLinePeriodSummary([iifl, promoter], "PROMOTER", from, to)[0].endValue, 900);
  assert.deepEqual(equityLinePeriodSummary([], "IIFL", from, to), []);
});

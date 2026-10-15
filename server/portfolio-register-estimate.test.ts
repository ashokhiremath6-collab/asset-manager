import test from "node:test";
import assert from "node:assert/strict";
import { buildRealEstateHistory } from "./real-estate-dated-history";
import { buildPrivateInvestmentHistory } from "./private-investment-dated-history";
import { portfolioRegisterEstimate } from "./portfolio-register-estimate";
import { buildPortfolioPeriodEstimate, portfolioMonthWindow } from "./portfolio-period-estimate";
import { registerEstimateFrom } from "./manual-asset-ledger";
import type { DashboardBridgeInput } from "../shared/dashboard-bridge";

const from = "2026-03-31", to = "2026-09-30", today = "2026-10-15";
const property = { id: "p", propertyName: "Fixture", entityId: "owner",
  currentValue: 100_000_000, purchaseDate: "2020-01-01", status: "Owned" };
const input = { from, to, today, bridgeAsOf: true, properties: [property],
  cashFlows: [], valuations: [], improvements: [], ownerNames: new Map([["owner", "Fixture"]]) };
const mark = (id: string, date: string, amount: number) => ({
  id, assetId: "p", entityId: "owner", currency: "INR", valuationDate: date, amount,
});
const sheet = (row: ReturnType<typeof buildRealEstateHistory>["investments"][number]): DashboardBridgeInput => ({
  startDate: "2026-04-01", openingDate: from, endDate: to, investments: [row],
  assetClasses: [], totals: [], excludedAssetClasses: [], warnings: [],
});
const noFx = async () => { throw new Error("No FX needed"); };

test("only approved black-box projection uses the unchanged corrected register value", async () => {
  const row = buildRealEstateHistory(input).investments[0];
  assert.equal(row.status, "unavailable");
  assert.equal(row.startValue, null);
  const original = JSON.stringify(row);
  const projected = portfolioRegisterEstimate(row, from, to);
  assert.equal(projected.startValue, property.currentValue);
  assert.equal(projected.endValue, property.currentValue);
  assert.equal(projected.registerEstimateApplied, true);
  assert.match(projected.reasons.join(" "), /unchanged-value assumption/);
  assert.equal(JSON.stringify(row), original);
  const result = await buildPortfolioPeriodEstimate(sheet(row),
    portfolioMonthWindow("2026-04-01", "2026-10-01", today), noFx);
  assert.equal(result.closingValue, property.currentValue);
  assert.equal(result.openingValue, property.currentValue);
  assert.equal(result.registerEstimatedCount, 1);
  assert.equal(result.includedCount, 1);
});

test("dated property revaluations override fallback and remain distinct from cash movements", () => {
  const row = buildRealEstateHistory({ ...input,
    valuations: [mark("open", from, 70_000_000), mark("revalue", "2026-07-15", 90_000_000)],
  }).investments[0];
  const result = portfolioRegisterEstimate(row, from, to);
  assert.equal(result.startValue, 70_000_000);
  assert.equal(result.endValue, 90_000_000);
  assert.equal(result.endValuationDate, "2026-07-15");
  assert.equal(result.registerEstimateApplied, undefined);
  assert.deepEqual(result.flows, []);
});

test("missing earlier boundary carries the dated mark, not a different current value", () => {
  const row = buildRealEstateHistory({ ...input,
    valuations: [mark("later", "2026-07-15", 90_000_000)],
  }).investments[0];
  const result = portfolioRegisterEstimate(row, from, to);
  assert.equal(result.startValue, 90_000_000);
  assert.equal(result.endValue, 90_000_000);
  assert.equal(result.startValuationDate, "2026-07-15");
});

test("fallback never bypasses owner, currency, conflicts, removals or sale safeguards", () => {
  for (const changes of [
    { valuations: [{ ...mark("bad-owner", to, 5), entityId: "other" }] },
    { valuations: [{ ...mark("bad-currency", to, 5), currency: "USD" }] },
    { valuations: [mark("one", to, 5), mark("two", to, 6)] },
    { properties: [{ ...property, status: "Sold" }] },
    { properties: [] as typeof property[], valuations: [mark("removed", to, 5)] },
  ]) {
    const row = buildRealEstateHistory({ ...input, ...changes }).investments[0];
    assert.equal(row.registerEstimate, undefined);
    assert.equal(portfolioRegisterEstimate(row, from, to).registerEstimateApplied, undefined);
  }
  assert.equal(registerEstimateFrom(0, today, true, [], [] as any[] )?.amount, 0);
  assert.equal(registerEstimateFrom(null, today, true, [], []), undefined);
});

test("private investment entry revaluations are read by the same dated pipeline", () => {
  const history = buildPrivateInvestmentHistory({
    from, to, today, bridgeAsOf: true, ownerNames: input.ownerNames, cashFlows: [],
    investments: [{ id: "p", entityId: "owner", companyName: "Fixture",
      currentValuation: 999, currency: "INR", status: "Active", investmentDate: "2020-01-01" }],
    valuations: [mark("old", from, 100), mark("new", "2026-08-31", 150)],
  });
  const row = portfolioRegisterEstimate(history.investments[0], from, to);
  assert.equal(row.startValue, 100);
  assert.equal(row.endValue, 150);
  assert.deepEqual(row.flows, []);
});

test("a recorded acquisition inside the period is not carried back before purchase", () => {
  const row = buildRealEstateHistory({ ...input,
    properties: [{ ...property, purchaseDate: "2026-06-15" }],
  }).investments[0];
  assert.equal(portfolioRegisterEstimate(row, from, to).startValue, 0);
  assert.equal(portfolioRegisterEstimate(row, from, to).endValue, property.currentValue);
});

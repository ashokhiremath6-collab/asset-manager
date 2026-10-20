import test from "node:test";
import assert from "node:assert/strict";
import { buildLrsPeriodReport, calculateLrsPeriodValues, registerLrsPeriodPerformanceRoute } from "./lrs-period-performance";
import type { DatedFxResult } from "./dated-fx";
import { aggregatePeriodRows, type PeriodInvestmentRow } from "@shared/period-report";

const from = "2026-04-01", to = "2026-09-30";
const fx = async (_currency: string, date: string): Promise<DatedFxResult> => ({
  status: "available", rateToInr: date === from ? 80 : date === to ? 90 : 85,
  date, requestedDate: date, currency: "USD", source: "fixture", reason: null,
} as DatedFxResult);

test("LRS period boundaries and actual flows use their own dated FX", async () => {
  const dates: string[] = [];
  const result = await calculateLrsPeriodValues(
    { date: from, amount: 100, currency: "USD" }, { date: to, amount: 160, currency: "USD" },
    [{ date: "2026-06-01", amount: -50, currency: "USD" },
      { date: "2026-08-01", amount: 5, currency: "USD" }],
    async (currency, date) => { dates.push(date); return fx(currency, date); });
  assert.equal(result.startValue, 8000);
  assert.equal(result.endValue, 14400);
  assert.deepEqual(result.flows, [{ date: "2026-06-01", amount: -4250 }, { date: "2026-08-01", amount: 425 }]);
  assert.deepEqual(dates.sort(), [from, "2026-06-01", "2026-08-01", to]);
  assert.ok(Number.isFinite(result.irrPct));
});

test("already-INR statement marks are never multiplied by foreign FX", async () => {
  const result = await calculateLrsPeriodValues({ date: from, amount: 10000, currency: "INR" },
    { date: to, amount: 11000, currency: "INR" }, [], async () => { throw new Error("FX must not be called"); });
  assert.equal(result.startValue, 10000);
  assert.equal(result.endValue, 11000);
});

test("missing or future dated FX fails closed rather than using today's exchange rate", async () => {
  for (const rate of [
    { status: "unavailable", rateToInr: null, date: null },
    { status: "available", rateToInr: 90, date: "2026-10-14" },
  ]) await assert.rejects(() => calculateLrsPeriodValues(
    { date: from, amount: 100, currency: "USD" }, { date: to, amount: 120, currency: "USD" },
    [], async () => rate as DatedFxResult), /exchange rate is unavailable/);
});

test("zero closing value retains actual exit receipts and pooled XIRR matches its individual window", async () => {
  const result = await calculateLrsPeriodValues({ date: from, amount: 100, currency: "INR" },
    { date: to, amount: 0, currency: "INR" },
    [{ date: "2026-08-01", amount: 120, currency: "INR" }], fx);
  const row: PeriodInvestmentRow = {
    key: "exit", name: "Exited fund", assetClass: "FOREIGN_STOCKS", currency: "INR",
    entityId: "owner", entityName: "Owner", accountId: "account", accountName: "Account",
    status: "ok", reasons: [], ...result, startValuationDate: from, endValuationDate: to,
    invested: 0, withdrawn: 120, gain: 20,
  };
  const total = aggregatePeriodRows([row], "FOREIGN_STOCKS", "INR", from, to);
  assert.equal(total.complete, true);
  assert.ok(Math.abs(total.irrPct! - row.irrPct!) < 1e-8);
});

async function routeFixture(query: Record<string, string>, missingOpening = false, quantityMismatch = false, integrated = false) {
  let handler: any;
  const app = { get: (_path: string, callback: any) => { handler = callback; } };
  const observations = ["2026-04-01", "2026-09-30"].flatMap((date, index) =>
    missingOpening && index === 0 ? [] : [{
      holding: { id: `h-${index}`, snapshotId: `s-${index}`, companyName: "Verified fund",
        entityId: "owner", accountId: "12345", isin: "US1234567890",
        quantity: 1, currentValue: index ? 11000 : 10000, currency: "INR",
        rawRowJson: { sourceKind: "dbs-investment-statement", nativeCurrency: "USD",
          nativeCurrentValue: index ? 120 : 100 } },
      portfolio: { id: "portfolio", name: "Account", entityId: "owner", currency: "INR" },
      metadata: { investmentType: "MUTUAL FUNDS", advisorId: "advisor" },
      snapshotAsOfDate: date, snapshotCreatedAt: date,
    }]);
  const deps: Parameters<typeof registerLrsPeriodPerformanceRoute>[1] = {
    resolveTenantId: async () => "tenant",
    userId: () => "user",
    withTenant: async (user, tenant, callback) => {
      assert.equal(user, "user"); assert.equal(tenant, "tenant");
      return callback({ select: () => ({ from: () => ({ where: async () => [{ id: "owner", name: "Owner" }] }) }) } as any);
    },
    loadReadSnapshot: async (_tx, tenant) => {
      assert.equal(tenant, "tenant");
      return { tenantId: tenant, rows: observations,
        correctedHoldings: new Map(observations.map(row => [row.holding.id, row.holding])), trades: [], events: [] } as any;
    },
    loadLedger: async (_tx, tenant, _id, _diag, throughDate) => {
      assert.equal(tenant, "tenant");
      return { cashFlows: [{ date: "2025-01-01", amount: -100, currency: "USD" }],
        projectedQuantity: quantityMismatch && throughDate === to ? 2 : 1,
        purchasedQuantity: 1, soldQuantity: 0 };
    },
    getDatedFxRate: fx,
  };
  registerLrsPeriodPerformanceRoute(app as any, deps);
  let status = 200, body: any;
  const res = { status: (code: number) => { status = code; return res; }, json: (data: any) => { body = data; } };
  if (integrated) {
    body = await buildLrsPeriodReport({ query } as any, "tenant", deps,
      { from, to, nearestStatements: query.nearestStatements === "1" });
  } else await handler({ query }, res);
  return { status, body };
}

test("the consolidated period page reuses canonical LRS continuity, dated FX and effective flows", async () => {
  for (const query of [{ from, to, entityIds: "owner" }, { from, to, entityIds: "" }]) {
    const standalone = await routeFixture(query);
    const integrated = await routeFixture(query, false, false, true);
    assert.deepEqual(integrated.body, standalone.body);
  }
  const result = await routeFixture({ from, to, entityIds: "owner" }, false, false, true);
  assert.equal(result.body.investments.length, 1, "repeat statement observations are not additional holdings");
  assert.equal(result.body.investments[0].status, "ok");
  assert.ok(result.body.total.endValue > 0);
});

test("LRS period endpoint joins exact statement continuity and avoids upload-day INR conversions", async () => {
  const { status, body } = await routeFixture({ from, to, entityIds: "owner" });
  assert.equal(status, 200);
  assert.equal(body.investments.length, 1);
  assert.equal(body.investments[0].startValue, 8000);
  assert.equal(body.investments[0].endValue, 10800);
  assert.equal(body.total.complete, true);
  assert.ok(Number.isFinite(body.total.irrPct));
});

test("LRS period endpoint rejects foreign owners and respects explicit empty and advisor scopes", async () => {
  assert.equal((await routeFixture({ from, to, entityIds: "foreign" })).status, 400);
  assert.equal((await routeFixture({ from, to, entityIds: "" })).body.investments.length, 0);
  assert.equal((await routeFixture({ from, to, advisorId: "other" })).body.investments.length, 0);
  assert.equal((await routeFixture({ from: "invalid", to })).status, 400);
});

test("LRS nearest mode resolves arbitrary dates to actual statements and rejects a single window", async () => {
  const result = await routeFixture({ from: "2026-04-03", to: "2026-09-28", nearestStatements: "1", entityIds: "owner" });
  assert.equal(result.status, 200);
  assert.equal(result.body.investments[0].status, "ok");
  assert.equal(result.body.investments[0].startValuationDate, from);
  assert.equal(result.body.investments[0].endValuationDate, to);
  const same = await routeFixture({ from: "2026-09-27", to: "2026-09-28", nearestStatements: "1" });
  assert.equal(same.body.investments[0].status, "unavailable");
  assert.equal(same.body.total.irrPct, null);
});

test("LRS period endpoint never guesses missing opening values or ignores statement unit mismatches", async () => {
  for (const result of [
    await routeFixture({ from, to }, true), await routeFixture({ from, to }, false, true),
  ]) {
    assert.equal(result.body.investments[0].status, "unavailable");
    assert.equal(result.body.total.complete, false);
    assert.equal(result.body.total.irrPct, null);
  }
});

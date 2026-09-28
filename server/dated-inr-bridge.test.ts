import test from "node:test";
import assert from "node:assert/strict";
import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
import type { PeriodInvestmentRow } from "@shared/period-report";
import type { DatedFxResult } from "./dated-fx";
import { buildDatedInrBridge } from "./dated-inr-bridge";

function investment(key: string, currency: string, start: number, end: number,
  startDate = "2026-04-01", endDate = "2026-04-30"): PeriodInvestmentRow {
  return {
    key, name: key, assetClass: currency === "INR" ? "BANK_CASH" : "FOREIGN_STOCKS",
    currency, entityId: null, entityName: null, accountId: null, accountName: null,
    status: "ok", reasons: [], startValue: start, endValue: end,
    startValuationDate: startDate, endValuationDate: endDate,
    invested: 0, withdrawn: 0, gain: end - start, irrPct: null, flows: [],
  };
}

function report(investments: PeriodInvestmentRow[]): DashboardBridgeInput {
  const aggregate = {
    startValue: 0, endValue: 0, invested: 0, withdrawn: 0, gain: 0,
    irrPct: null, investmentCount: investments.length, excludedCount: 0, complete: true,
  };
  return {
    startDate: "2026-04-01", openingDate: "2026-04-01", endDate: "2026-04-30",
    investments, totals: [{ ...aggregate, assetClass: "ALL", currency: "INR" }],
    assetClasses: ["BANK_CASH", "FOREIGN_STOCKS"].filter(assetClass =>
      investments.some(row => row.assetClass === assetClass)).map(assetClass =>
      ({ ...aggregate, assetClass, currency: assetClass === "BANK_CASH" ? "INR" : "USD" })),
    excludedAssetClasses: [], warnings: [],
  };
}

function fx(rates: Record<string, number>): (currency: string, date: string) => Promise<DatedFxResult> {
  return async (currency, date) => {
    const rate = rates[`${currency}:${date}`];
    return {
      status: rate == null ? "unavailable" : "available",
      currency, requestedDate: date, date: rate == null ? null : date,
      rateToInr: rate ?? null, source: "test daily close",
    };
  };
}

test("converts each foreign mark at its own dated rate before adding INR totals", async () => {
  const result = await buildDatedInrBridge(report([
    investment("bank", "INR", 100, 120),
    investment("usd-first", "USD", 10, 12),
    investment("usd-second", "USD", 2, 3, "2026-04-02", "2026-04-29"),
  ]), fx({
    "USD:2026-04-01": 85, "USD:2026-04-30": 87,
    "USD:2026-04-02": 86, "USD:2026-04-29": 88,
  }));
  const foreign = result.classes.find(row => row.assetClass === "FOREIGN_STOCKS")!;
  assert.equal(foreign.startValue, 1022);
  assert.equal(foreign.endValue, 1308);
  assert.equal(foreign.change, 286);
  assert.equal(result.total.startValue, 1122);
  assert.equal(result.total.endValue, 1428);
  assert.equal(result.total.change, 306);
  assert.equal(foreign.rows[0].startFx.rate, 85);
  assert.equal(foreign.rows[1].endFx.date, "2026-04-29");
});

test("missing dated FX excludes the whole row and never invents a net-worth change", async () => {
  const result = await buildDatedInrBridge(report([
    investment("bank", "INR", 100, 120),
    investment("usd", "USD", 10, 12),
  ]), fx({ "USD:2026-04-01": 85 }));
  assert.equal(result.total.startValue, 100);
  assert.equal(result.total.endValue, 120);
  assert.equal(result.total.change, null);
  assert.equal(result.total.complete, false);
  assert.equal(result.classes.find(row => row.assetClass === "FOREIGN_STOCKS")!.rows[0].status, "unavailable");
});

test("an amount without a valuation date is unavailable, but zero needs no FX", async () => {
  const withoutDate = investment("undated", "USD", 10, 12);
  withoutDate.startValuationDate = null;
  const zero = investment("new", "USD", 0, 4);
  zero.startValuationDate = null;
  const result = await buildDatedInrBridge(report([withoutDate, zero]), fx({ "USD:2026-04-30": 87 }));
  assert.equal(result.classes[0].startValue, 0);
  assert.equal(result.classes[0].endValue, 348);
  assert.equal(result.classes[0].change, null);
});
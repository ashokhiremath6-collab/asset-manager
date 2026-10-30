import test from "node:test";
import assert from "node:assert/strict";
import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
import type { PeriodInvestmentRow } from "@shared/period-report";
import type { DatedFxResult } from "./dated-fx";
import { buildDatedInrBridge } from "./dated-inr-bridge";
import { buildDatedMfHistory } from "./mf-dated-history";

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

test("partial change pairs covered positions instead of subtracting unrelated boundary subtotals", async () => {
  const oneSided: PeriodInvestmentRow = { ...investment("one-sided", "INR", 0, 900),
    status: "unavailable", boundaryValuesIndependent: true, startValue: null };
  const missing: PeriodInvestmentRow = { ...investment("missing", "INR", 0, 0),
    status: "unavailable", startValue: null, endValue: null };
  const sheet = await buildDatedInrBridge(report([
    investment("covered", "INR", 100, 110), oneSided, missing,
  ]), fx({}));
  assert.equal(sheet.total.complete, false);
  assert.equal(sheet.total.startValue, 100);
  assert.equal(sheet.total.endValue, 1010);
  assert.equal(sheet.total.change, null);
  assert.equal(sheet.total.knownChange, 10, "the unknown opening must not be treated as zero");
  assert.equal(sheet.classes[0].knownChange, 10);
  assert.match(sheet.note, /only positions with both opening and closing values/);
  const zero = await buildDatedInrBridge(report([investment("zero", "INR", 0, 0), missing]), fx({}));
  assert.equal(zero.total.knownChange, 0);
  const unknown = await buildDatedInrBridge(report([missing]), fx({}));
  assert.equal(unknown.total.knownChange, null);
});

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

test("each fund class retains a verified opening independently of a failed closing lookup", async () => {
  for (const assetClass of ["MUTUAL_FUND", "EQUITY_ETF", "DEBT_FUND", "SHORT_TERM_FUNDS"]) {
    const source: PeriodInvestmentRow = {
      ...investment(assetClass, "INR", 53939518.68, 0), assetClass,
      status: "unavailable", endValue: null, endValuationDate: null,
      boundaryValuesIndependent: false, startValueIndependent: true, endValueIndependent: false,
      reasons: ["Closing NAV temporarily unavailable"],
    };
    const result = await buildDatedInrBridge(report([source]), fx({}));
    assert.equal(result.total.startValue, source.startValue, assetClass);
    assert.equal(result.classes[0].startComplete, true, assetClass);
    assert.equal(result.total.endValue, null, assetClass);
    assert.equal(result.total.change, null, assetClass);
    assert.equal(result.total.knownChange, null, assetClass);
    assert.equal(result.total.complete, false, assetClass);
    const reverse = await buildDatedInrBridge(report([{
      ...source, startValue: null, startValuationDate: null, startValueIndependent: false,
      endValue: 55000000, endValuationDate: "2026-04-30", endValueIndependent: true,
    }]), fx({}));
    assert.equal(reverse.total.startValue, null, assetClass);
    assert.equal(reverse.total.endValue, 55000000, assetClass);
    assert.equal(reverse.total.change, null, assetClass);
    const unsupported = await buildDatedInrBridge(report([{
      ...source, startValueIndependent: false,
    }]), fx({}));
    assert.equal(unsupported.total.startValue, null, "an amount alone is not verified position evidence");
  }
});

test("single-date register and two-date bridge retain identical opening evidence across all fund classes", async () => {
  const from = "2026-10-01", to = "2026-10-30";
  for (const assetClass of ["MUTUAL_FUND", "EQUITY_ETF", "DEBT_FUND", "SHORT_TERM_FUNDS"] as const) {
    const holding = { id: `holding-${assetClass}`, portfolioId: "book", entityId: "owner",
      entityName: "Owner", companyName: assetClass === "EQUITY_ETF" ? "Nippon India Nifty BeES" : "Fund",
      currency: "INR", quantity: 100, purchaseDate: "2025-01-01", purchaseValue: 1000,
      currentValue: 1500, valuationDate: "2026-10-31", ledgerIds: [], flows: null, reason: null };
    const input = { from, to, today: "2026-10-31", assetClass,
      holdings: [holding], positions: [holding], transactions: [],
      value: async (_holding: any, units: number, date: string) => {
        if (date === to) throw new Error("Temporary closing NAV failure");
        return { marketValue: units * 12.3456, priceDate: date };
      } };
    const [register, bridgeSource] = await Promise.all([
      buildDatedMfHistory({ ...input, to: from }), buildDatedMfHistory(input),
    ]);
    assert.equal(register.investments.length, 1, assetClass);
    assert.equal(register.investments[0].status, "ok", assetClass);
    assert.equal(bridgeSource.investments[0].startValueIndependent, true, assetClass);
    assert.equal(bridgeSource.investments[0].endValueIndependent, false, assetClass);
    assert.equal(bridgeSource.investments[0].irrPct, null, assetClass);
    const sheet = await buildDatedInrBridge({
      ...report(bridgeSource.investments), openingDate: from, startDate: from, endDate: to,
    }, fx({}));
    assert.equal(sheet.total.startValue, Math.round(register.investments[0].startValue! * 100) / 100, assetClass);
    assert.equal(sheet.classes[0].startComplete, true, assetClass);
    assert.equal(sheet.classes[0].rows[0].startValuationDate, from, assetClass);
    assert.equal(sheet.total.endValue, null, assetClass);
    assert.equal(sheet.total.change, null, assetClass);
    assert.equal(sheet.total.knownChange, null, assetClass);
    assert.equal(sheet.total.complete, false, assetClass);
    assert.equal(holding.quantity, 100, "no saved units are changed");
  }
});

test("converts native positions at each selected balance-sheet date before adding INR totals", async () => {
  const result = await buildDatedInrBridge(report([
    investment("bank", "INR", 100, 120),
    investment("usd-first", "USD", 10, 12),
    investment("usd-second", "USD", 2, 3, "2026-04-02", "2026-04-29"),
  ]), fx({
    "USD:2026-04-01": 85, "USD:2026-04-30": 87,
    "USD:2026-04-02": 86, "USD:2026-04-29": 88,
  }));
  const foreign = result.classes.find(row => row.assetClass === "FOREIGN_STOCKS")!;
  assert.equal(foreign.startValue, 1020);
  assert.equal(foreign.endValue, 1305);
  assert.equal(foreign.change, 285);
  assert.equal(result.total.startValue, 1120);
  assert.equal(result.total.endValue, 1425);
  assert.equal(result.total.change, 305);
  assert.equal(result.total.change,
    result.classes.reduce((sum, row) => sum + (row.change ?? 0), 0));
  assert.equal(result.total.change,
    Math.round((result.total.endValue! - result.total.startValue!) * 100) / 100);
  assert.equal(foreign.rows[0].startFx.rate, 85);
  assert.equal(foreign.rows[1].endFx.date, "2026-04-30");
});

test("net-worth change is the sum of class changes even if the return report is incomplete", async () => {
  const input = report([
    investment("bank", "INR", 100, 120),
    investment("foreign", "USD", 10, 12),
  ]);
  input.assetClasses[0].complete = false;
  input.totals[0].complete = false;
  const result = await buildDatedInrBridge(input, fx({
    "USD:2026-04-01": 85, "USD:2026-04-30": 87,
  }));
  assert.equal(result.total.complete, true);
  assert.equal(result.total.startValue, 950);
  assert.equal(result.total.endValue, 1164);
  assert.equal(result.total.change, 214);
  assert.equal(result.total.change, result.classes.reduce((sum, row) => sum + row.change!, 0));
  assert.equal(result.total.change, result.total.endValue! - result.total.startValue!);
});

test("preserves estimated valuation provenance and actual source valuation dates", async () => {
  const estimated = investment("carried-close", "USD", 10, 12,
    "2026-03-31", "2026-04-29");
  estimated.valuationEstimated = true;
  const result = await buildDatedInrBridge(report([estimated]), fx({
    "USD:2026-04-01": 85, "USD:2026-04-30": 87,
  }));
  const row = result.classes[0].rows[0];
  assert.equal(row.valuationEstimated, true);
  assert.equal(row.startValuationDate, "2026-03-31");
  assert.equal(row.endValuationDate, "2026-04-29");
  assert.equal(result.classes[0].estimatedCount, 1);
  assert.equal(result.total.estimatedCount, 1);
});

test("catalog classes without investment rows remain unavailable, not zero", async () => {
  const input = report([investment("bank", "INR", 100, 120)]);
  input.assetClasses.push({
    assetClass: "DEBT_FUND", currency: "INR", startValue: 0, endValue: 0,
    invested: 0, withdrawn: 0, gain: 0, irrPct: null, investmentCount: 1,
    excludedCount: 0, complete: true,
  });
  const result = await buildDatedInrBridge(input, fx({}));
  const missing = result.classes.find(row => row.assetClass === "DEBT_FUND")!;
  assert.equal(missing.startValue, null);
  assert.equal(missing.endValue, null);
  assert.equal(missing.change, null);
  assert.equal(missing.complete, false);
  assert.equal(result.total.startValue, 100);
  assert.equal(result.total.endValue, 120);
  assert.equal(result.total.change, null);
  assert.equal(result.total.complete, false);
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
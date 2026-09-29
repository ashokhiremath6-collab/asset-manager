import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildPeriodPerformanceReport,
  computePeriodCoverage,
  type PeriodPerformanceOptions,
} from "./period-performance";
import { aggregatePeriodRows } from "@shared/period-report";
import type { GainsHolding, GainsPortfolio } from "./historical-gains-valuation";

const START = "2026-01-01";
const END = "2026-06-30";
const OPENING = "2025-12-31";

const allEntities = () => true;

function holding(partial: Partial<GainsHolding> & { companyName: string; quantity: number }): GainsHolding {
  return { ticker: null, isin: null, currency: "INR", ...partial };
}

function baseOptions(overrides: Partial<PeriodPerformanceOptions>): PeriodPerformanceOptions {
  return {
    startDate: START,
    endDate: END,
    portfolios: [],
    snapshots: [],
    getHoldings: async () => [],
    tradeTransactions: [],
    pmsCashFlows: [],
    matchesEntity: allEntities,
    valueHolding: async () => null,
    ...overrides,
  };
}

const equityPortfolio: GainsPortfolio = {
  id: "p1", name: "Zerodha", type: "DIRECT_EQUITY", currency: "INR", entityId: "e1",
};

const lrsPortfolio: GainsPortfolio = {
  id: "lrs1", name: "DBS LRS", type: "FOREIGN_STOCKS", currency: "USD", entityId: "e1",
};

test("dashboard carries Wealth Register LRS statement positions until the next upload", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    startDate: "2026-05-01", endDate: "2026-06-30",
    portfolios: [lrsPortfolio],
    snapshots: [{ id: "dec", portfolioId: "lrs1", asOfDate: "2025-12-31",
      createdAt: new Date("2026-01-04") }],
    getHoldings: async () => [holding({
      companyName: "Global Co", isin: "US0000000001", currency: "INR",
      quantity: 10, currentValue: 1000,
    })],
    tradeTransactions: [{
      id: "intermediate-sale", portfolioId: "lrs1", entityId: "e1", name: "Global Co",
      isin: "US0000000001", action: "SELL", quantity: 2, amount: 200,
      currency: "INR", tradeDate: "2026-05-15", assetType: "foreign_stock",
    }],
    carryForeignSnapshotPositions: true,
  }));
  const row = report.investments.find(candidate => candidate.assetClass === "FOREIGN_STOCKS")!;
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 1000);
  assert.equal(row.endValue, 1000);
  assert.equal(row.endPositionDate, "2025-12-31");
  assert.equal(row.endValuationDate, "2025-12-31");
  assert.equal(row.valuationEstimated, true);
  assert.equal(row.gain, null);
  assert.equal(row.irrPct, null);
});

test("quarterly LRS statements supply past positions without looking ahead", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    startDate: "2026-04-16",
    endDate: "2026-08-15",
    portfolios: [lrsPortfolio],
    snapshots: [
      { id: "mar", portfolioId: "lrs1", asOfDate: "2026-03-31", createdAt: new Date("2026-04-05") },
      { id: "jun", portfolioId: "lrs1", asOfDate: "2026-06-30", createdAt: new Date("2026-07-05") },
      { id: "sep", portfolioId: "lrs1", asOfDate: "2026-09-30", createdAt: new Date("2026-10-05") },
    ],
    getHoldings: async (id) => [holding({
      companyName: "Global Co",
      isin: "US0000000001",
      currency: "USD",
      quantity: id === "mar" ? 10 : id === "jun" ? 12 : 99,
      currentValue: id === "mar" ? 1000 : id === "jun" ? 1440 : 9999,
    })],
  }));

  const row = report.investments.find((candidate) => candidate.name === "Global Co")!;
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 1000);
  assert.equal(row.endValue, 1440);
  assert.equal(row.startPositionDate, "2026-03-31");
  assert.equal(row.endPositionDate, "2026-06-30");
  assert.ok(report.warnings.some((warning) => warning.includes("2026-08-15") && warning.includes("2026-06-30")));
});

test("quarterly LRS statements support a three-year lookback from 2023", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    startDate: "2023-09-24",
    endDate: "2026-09-23",
    portfolios: [lrsPortfolio],
    snapshots: [
      { id: "jun-2023", portfolioId: "lrs1", asOfDate: "2023-06-30", createdAt: new Date("2023-07-05") },
      { id: "sep-2023", portfolioId: "lrs1", asOfDate: "2023-09-30", createdAt: new Date("2023-10-05") },
      { id: "jun-2026", portfolioId: "lrs1", asOfDate: "2026-06-30", createdAt: new Date("2026-07-05") },
      { id: "sep-2026", portfolioId: "lrs1", asOfDate: "2026-09-30", createdAt: new Date("2026-10-05") },
    ],
    getHoldings: async (id) => [holding({
      companyName: "Three Year Global Note",
      isin: "US0000000002",
      currency: "USD",
      quantity: id === "jun-2023" ? 100 : id === "jun-2026" ? 125 : 999,
      currentValue: id === "jun-2023" ? 10_000 : id === "jun-2026" ? 15_000 : 999_999,
    })],
  }));

  const row = report.investments.find((candidate) => candidate.name === "Three Year Global Note")!;
  assert.equal(row.status, "ok");
  assert.equal(row.startPositionDate, "2023-06-30");
  assert.equal(row.endPositionDate, "2026-06-30");
  assert.equal(row.startValue, 10_000);
  assert.equal(row.endValue, 15_000);
  assert.ok(report.warnings.some((warning) => warning.includes("2023-09-23") && warning.includes("2023-06-30")));
  assert.ok(report.warnings.some((warning) => warning.includes("2026-09-23") && warning.includes("2026-06-30")));
});

test("LRS statements older than one quarter remain unavailable", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    startDate: "2026-05-01",
    endDate: "2026-08-15",
    portfolios: [lrsPortfolio],
    snapshots: [
      { id: "old", portfolioId: "lrs1", asOfDate: "2025-12-31", createdAt: new Date("2026-01-05") },
    ],
    getHoldings: async () => [holding({
      companyName: "Global Co", isin: "US0000000001", currency: "USD", quantity: 10, currentValue: 1000,
    })],
  }));

  assert.ok(report.warnings.some((warning) => warning.includes("more than 100 days")));
  assert.equal(report.investments.length, 0);
});

test("merger shares are non-cash; fractional cash is a receipt and an undone receipt is excluded", async () => {
  const base = { portfolioId: "p1", entityId: "e1", name: "Acme Ltd", isin: "INE000000001", assetType: "equity", currency: "INR", tradeDate: "2026-03-01" };
  const cash = { ...base, id: "fractional-cash", action: "MERGER_CASH", quantity: 0, amount: 240 };
  for (const undone of [false, true]) {
    const report = await buildPeriodPerformanceReport(baseOptions({
      portfolios: [equityPortfolio],
      snapshots: [
        { id: "s1", portfolioId: "p1", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
        { id: "s2", portfolioId: "p1", asOfDate: END, createdAt: new Date("2026-07-01") },
      ],
      getHoldings: async () => [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 100000 })],
      tradeTransactions: [
        { ...base, id: "merger-in", action: "MERGER_IN", quantity: 20, amount: 0 },
        { ...base, id: "merger-out", action: "MERGER_OUT", quantity: 20, amount: 0 },
        cash,
        ...(undone ? [{ ...cash, id: "undo-cash", amount: -240, reversalOfTransactionId: cash.id }] : []),
      ],
    }));
    assert.equal(report.investments[0].withdrawn, undone ? 0 : 240);
    assert.equal(report.investments[0].invested, 0);
  }
});

test("held position across the full period: IRR from boundary statement values", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio],
    snapshots: [
      { id: "s1", portfolioId: "p1", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s2", portfolioId: "p1", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => id === "s1"
      ? [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 100000 })]
      : [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 120000 })],
  }));

  assert.equal(report.investments.length, 1);
  const row = report.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 100000);
  assert.equal(row.endValue, 120000);
  assert.equal(row.gain, 20000);
  // 20% over ~181 days annualizes to roughly 44%.
  assert.ok(row.irrPct! > 40 && row.irrPct! < 50, `irr ${row.irrPct}`);
  assert.equal(report.totals.length, 1);
  assert.equal(report.totals[0].complete, true);
  assert.equal(report.totals[0].gain, 20000);
});

test("position opened during the period starts from zero with buy flows", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio],
    snapshots: [
      { id: "s1", portfolioId: "p1", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s2", portfolioId: "p1", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => id === "s1"
      ? []
      : [holding({ companyName: "Newco", isin: "INE000000002", quantity: 10, currentValue: 55000 })],
    tradeTransactions: [{
      portfolioId: "p1", action: "BUY", name: "Newco", isin: "INE000000002",
      assetType: "equity", amount: 50000, charges: 100, currency: "INR", tradeDate: "2026-03-01",
    }],
  }));

  const row = report.investments.find((r) => r.name === "Newco")!;
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 0);
  assert.equal(row.endValue, 55000);
  assert.equal(row.invested, 50100);
  assert.equal(row.gain, 55000 - 50100);
  assert.ok(row.irrPct! > 0);
});

test("unlinked switches are not external contributions and dividends are receipts", async () => {
  const fundPortfolio: GainsPortfolio = {
    id: "mf1", name: "Fund account", type: "MUTUAL_FUND", currency: "INR", entityId: "e1",
  };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [fundPortfolio],
    snapshots: [
      { id: "mf-s1", portfolioId: "mf1", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "mf-s2", portfolioId: "mf1", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async () =>
      [holding({ companyName: "Liquid Fund", isin: "INF000000001", quantity: 100, currentValue: 10000 })],
    tradeTransactions: [
      {
        portfolioId: "mf1", action: "SWITCH_IN", switchLinkState: "UNLINKED",
        name: "Liquid Fund", isin: "INF000000001", assetType: "mutual_fund",
        amount: 5000, currency: "INR", tradeDate: "2026-03-01",
      },
      {
        portfolioId: "mf1", action: "DIVIDEND", name: "Liquid Fund", isin: "INF000000001",
        assetType: "mutual_fund", amount: 500, currency: "INR", tradeDate: "2026-04-01",
      },
    ],
  }));
  const row = report.investments.find((investment) => investment.name === "Liquid Fund")!;
  assert.equal(row.invested, 0, "unlinked switch must not be treated as contributed capital");
  assert.equal(row.withdrawn, 500, "dividend is a positive fund cash receipt");
  assert.equal(row.gain, 500);
});

test("position closed during the period ends at zero via recorded sale", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio],
    snapshots: [
      { id: "s1", portfolioId: "p1", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s2", portfolioId: "p1", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => id === "s1"
      ? [holding({ companyName: "Oldco", isin: "INE000000003", quantity: 50, currentValue: 30000 })]
      : [],
    tradeTransactions: [{
      portfolioId: "p1", action: "SELL", name: "Oldco", isin: "INE000000003",
      assetType: "equity", amount: 32000, charges: 50, currency: "INR", tradeDate: "2026-04-01",
    }],
  }));

  const row = report.investments.find((r) => r.name === "Oldco")!;
  assert.equal(row.status, "ok");
  assert.equal(row.endValue, 0);
  assert.equal(row.withdrawn, 31950);
  assert.equal(row.gain, 31950 - 30000);
});

test("position vanishing without a recorded sale is explicitly unavailable", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio],
    snapshots: [
      { id: "s1", portfolioId: "p1", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s2", portfolioId: "p1", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => id === "s1"
      ? [holding({ companyName: "Ghost Ltd", isin: "INE000000004", quantity: 10, currentValue: 10000 })]
      : [],
  }));

  const row = report.investments.find((r) => r.name === "Ghost Ltd")!;
  assert.equal(row.status, "unavailable");
  assert.equal(row.gain, null);
  assert.equal(row.irrPct, null);
  assert.ok(row.reasons.some((r) => r.includes("no recorded sale")));
  assert.equal(report.totals[0].complete, false);
  assert.equal(report.totals[0].excludedCount, 1);
});

test("unpriceable holding is unavailable, never zero, and does not poison others", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio],
    snapshots: [
      // Start snapshot 3 days before the boundary forces historical pricing.
      { id: "s1", portfolioId: "p1", asOfDate: "2025-12-28", createdAt: new Date("2025-12-29") },
      { id: "s2", portfolioId: "p1", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => id === "s1"
      ? [
        holding({ companyName: "Priceable", isin: "INE000000005", quantity: 100, currentValue: 90000 }),
        // No market price AND no stated value on the near-boundary statement.
        holding({ companyName: "Unpriceable", isin: "INE000000006", quantity: 10, currentValue: null }),
      ]
      : [
        holding({ companyName: "Priceable", isin: "INE000000005", quantity: 100, currentValue: 99000 }),
        holding({ companyName: "Unpriceable", isin: "INE000000006", quantity: 10, currentValue: null }),
      ],
    valueHolding: async (_portfolio, h, date) => {
      if (h.companyName === "Priceable") return { marketValue: 91000, priceDate: date, source: "historical_stock_close" };
      return null;
    },
  }));

  const good = report.investments.find((r) => r.name === "Priceable")!;
  assert.equal(good.status, "ok");
  assert.equal(good.startValue, 91000);
  assert.equal(good.endValue, 99000);

  const bad = report.investments.find((r) => r.name === "Unpriceable")!;
  assert.equal(bad.status, "unavailable");
  assert.ok(bad.reasons.some((r) => r.includes("no price available")));
  const classRow = report.assetClasses.find((c) => c.assetClass === "DIRECT_EQUITY")!;
  assert.equal(classRow.complete, false);
});

test("identity traded after its statement date is unavailable at that boundary", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio],
    snapshots: [
      { id: "s1", portfolioId: "p1", asOfDate: "2025-12-28", createdAt: new Date("2025-12-29") },
      { id: "s2", portfolioId: "p1", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => id === "s1"
      ? [holding({ companyName: "Churner", isin: "INE000000007", quantity: 100, currentValue: 90000 })]
      : [holding({ companyName: "Churner", isin: "INE000000007", quantity: 120, currentValue: 99000 })],
    // BUY between the 2025-12-28 statement and the 2025-12-31 opening boundary.
    tradeTransactions: [{
      portfolioId: "p1", action: "BUY", name: "Churner", isin: "INE000000007",
      assetType: "equity", amount: 15000, currency: "INR", tradeDate: "2025-12-30",
    }],
    valueHolding: async (_p, _h, date) => ({ marketValue: 90000, priceDate: date, source: "historical_stock_close" }),
  }));

  const row = report.investments.find((r) => r.name === "Churner")!;
  assert.equal(row.status, "unavailable");
  assert.ok(row.reasons.some((r) => r.includes("traded after")));
});

test("an undone trade cancels exactly: reversal rows negate the forward flow", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio],
    snapshots: [
      { id: "s1", portfolioId: "p1", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s2", portfolioId: "p1", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => id === "s1"
      ? [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 100000 })]
      : [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 120000 })],
    tradeTransactions: [
      // A SELL that was imported and then undone. The reversal row carries the
      // inverse action, a negated amount, and the original positive charges.
      {
        portfolioId: "p1", action: "SELL", name: "Acme Ltd", isin: "INE000000001",
        assetType: "equity", amount: 32000, charges: 50, currency: "INR", tradeDate: "2026-03-01",
      },
      {
        portfolioId: "p1", action: "BUY", name: "Acme Ltd", isin: "INE000000001",
        assetType: "equity", amount: -32000, charges: 50, currency: "INR", tradeDate: "2026-03-01",
        reversalOfTransactionId: "t-orig",
      },
    ],
  }));

  const row = report.investments.find((r) => r.name === "Acme Ltd")!;
  assert.equal(row.status, "ok");
  // Flows cancel exactly, so the result matches the clean held-position case.
  assert.equal(row.gain, 20000);
  assert.ok(row.irrPct! > 40 && row.irrPct! < 50, `irr ${row.irrPct}`);
});

test("identity bought after the statement but absent from it is unavailable, not zero", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio],
    snapshots: [
      // Statement 3 days before the opening boundary, without Newco.
      { id: "s1", portfolioId: "p1", asOfDate: "2025-12-28", createdAt: new Date("2025-12-29") },
      { id: "s2", portfolioId: "p1", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => id === "s1"
      ? []
      : [holding({ companyName: "Newco", isin: "INE000000002", quantity: 10, currentValue: 55000 })],
    // Bought BEFORE the period, between the statement date and the boundary:
    // the buy flow is outside the period, so a zero start would fake a gain.
    tradeTransactions: [{
      portfolioId: "p1", action: "BUY", name: "Newco", isin: "INE000000002",
      assetType: "equity", amount: 50000, charges: 100, currency: "INR", tradeDate: "2025-12-30",
    }],
  }));

  const row = report.investments.find((r) => r.name === "Newco")!;
  assert.equal(row.status, "unavailable");
  assert.equal(row.startValue, null);
  assert.ok(row.reasons.some((r) => r.includes("traded after")));
});

test("missing start statement makes portfolio investments unavailable, not zero", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio],
    snapshots: [
      { id: "s2", portfolioId: "p1", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async () =>
      [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 120000 })],
  }));

  const row = report.investments[0];
  assert.equal(row.status, "unavailable");
  assert.equal(row.startValue, null);
  assert.ok(report.warnings.some((w) => w.includes("no holdings statement")));
});

test("currencies are never mixed in one IRR: separate totals per currency", async () => {
  const usdPortfolio: GainsPortfolio = {
    id: "p2", name: "IBKR", type: "FOREIGN_STOCKS", currency: "USD", entityId: "e1",
  };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio, usdPortfolio],
    snapshots: [
      { id: "s1", portfolioId: "p1", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s2", portfolioId: "p1", asOfDate: END, createdAt: new Date("2026-07-01") },
      { id: "s3", portfolioId: "p2", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s4", portfolioId: "p2", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => {
      if (id === "s1") return [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 100000 })];
      if (id === "s2") return [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 110000 })];
      if (id === "s3") return [holding({ companyName: "Apple", ticker: "AAPL", currency: "USD", quantity: 10, currentValue: 2000 })];
      return [holding({ companyName: "Apple", ticker: "AAPL", currency: "USD", quantity: 10, currentValue: 2500 })];
    },
  }));

  assert.equal(report.totals.length, 2);
  const inr = report.totals.find((t) => t.currency === "INR")!;
  const usd = report.totals.find((t) => t.currency === "USD")!;
  assert.equal(inr.gain, 10000);
  assert.equal(usd.gain, 500);
});

test("PMS portfolio uses statement totals and cash flows, disclosing anchor dates", async () => {
  const pms: GainsPortfolio = { id: "pms1", name: "Marcellus", type: "PMS", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [pms],
    snapshots: [
      { id: "ps1", portfolioId: "pms1", asOfDate: "2025-12-15", createdAt: new Date("2025-12-20"), totalValue: 1000000 },
      { id: "ps2", portfolioId: "pms1", asOfDate: "2026-06-20", createdAt: new Date("2026-06-25"), totalValue: 1100000 },
    ],
    pmsCashFlows: [
      { portfolioId: "pms1", date: "2026-02-01", amount: 50000, type: "INVESTMENT" },
      { portfolioId: "pms1", date: "2026-05-01", amount: 10000, type: "DISTRIBUTION" },
    ],
  }));

  const row = report.investments.find((r) => r.assetClass === "PMS")!;
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 1000000);
  assert.equal(row.endValue, 1100000);
  assert.equal(row.startValuationDate, "2025-12-15");
  assert.equal(row.endValuationDate, "2026-06-20");
  assert.equal(row.invested, 50000);
  assert.equal(row.withdrawn, 10000);
  assert.equal(row.gain, 1100000 - 1000000 - 50000 + 10000);
  assert.ok(report.warnings.some((w) => w.includes("2025-12-15 statement")));
});

test("PMS quarterly statements can anchor requested dates within a full quarter", async () => {
  const pms: GainsPortfolio = { id: "pms1", name: "Quarterly PMS", type: "PMS", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [pms],
    snapshots: [
      { id: "ps1", portfolioId: "pms1", asOfDate: "2025-10-01", createdAt: new Date("2025-10-05"), totalValue: 1000000 },
      { id: "ps2", portfolioId: "pms1", asOfDate: "2026-04-01", createdAt: new Date("2026-04-05"), totalValue: 1120000 },
    ],
    pmsCashFlows: [
      { portfolioId: "pms1", date: "2026-01-15", amount: 50000, type: "INVESTMENT" },
    ],
  }));

  const row = report.investments.find((candidate) => candidate.assetClass === "PMS")!;
  assert.equal(row.status, "ok");
  assert.equal(row.startValuationDate, "2025-10-01");
  assert.equal(row.endValuationDate, "2026-04-01");
  assert.equal(row.invested, 50000);
  assert.equal(row.gain, 1120000 - 1000000 - 50000);
  assert.ok(report.warnings.some((warning) => warning.includes("2025-10-01 statement")));
  assert.ok(report.warnings.some((warning) => warning.includes("2026-04-01 statement")));
});

test("PMS with no statement near the start is unavailable unless it began in-period", async () => {
  const pms: GainsPortfolio = { id: "pms1", name: "Old PMS", type: "PMS", currency: "INR", entityId: "e1" };
  const stale = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [pms],
    snapshots: [
      { id: "ps0", portfolioId: "pms1", asOfDate: "2025-06-30", createdAt: new Date("2025-07-05"), totalValue: 900000 },
      { id: "ps2", portfolioId: "pms1", asOfDate: "2026-06-20", createdAt: new Date("2026-06-25"), totalValue: 1100000 },
    ],
  }));
  assert.equal(stale.investments[0].status, "unavailable");

  const newPms: GainsPortfolio = { id: "pms2", name: "New PMS", type: "PMS", currency: "INR", entityId: "e1" };
  const inception = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [newPms],
    snapshots: [
      { id: "ps3", portfolioId: "pms2", asOfDate: "2026-06-20", createdAt: new Date("2026-06-25"), totalValue: 520000 },
    ],
    pmsCashFlows: [
      { portfolioId: "pms2", date: "2026-02-15", amount: 500000, type: "INVESTMENT" },
    ],
  }));
  const row = inception.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 0);
  assert.equal(row.invested, 500000);
  assert.equal(row.gain, 20000);
  assert.ok(row.irrPct! > 0);
});

test("PMS cash flow after the end statement makes the row unavailable", async () => {
  const pms: GainsPortfolio = { id: "pms1", name: "Marcellus", type: "PMS", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [pms],
    snapshots: [
      { id: "ps1", portfolioId: "pms1", asOfDate: "2025-12-15", createdAt: new Date("2025-12-20"), totalValue: 1000000 },
      { id: "ps2", portfolioId: "pms1", asOfDate: "2026-06-15", createdAt: new Date("2026-06-20"), totalValue: 1100000 },
    ],
    pmsCashFlows: [
      // Falls inside the requested period but after the last statement — the
      // measured window would silently ignore it.
      { portfolioId: "pms1", date: "2026-06-25", amount: 200000, type: "INVESTMENT" },
    ],
  }));

  const row = report.investments.find((r) => r.assetClass === "PMS")!;
  assert.equal(row.status, "unavailable");
  assert.equal(row.irrPct, null);
  assert.ok(row.reasons.some((r) => r.includes("after its 2026-06-15 statement")));
});

test("dashboard bridge excludes pre-period PMS flows and carries the latest saved position", async () => {
  const pms: GainsPortfolio = { id: "pms1", name: "Marcellus", type: "PMS", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [pms],
    snapshots: [
      { id: "ps1", portfolioId: "pms1", asOfDate: "2025-12-15", createdAt: new Date("2025-12-20"), totalValue: 1000000 },
      { id: "ps2", portfolioId: "pms1", asOfDate: END, createdAt: new Date("2026-07-01"), totalValue: 1100000 },
    ],
    pmsCashFlows: [
      { portfolioId: "pms1", date: "2025-12-20", amount: 200000, type: "INVESTMENT" },
      { portfolioId: "pms1", date: "2026-03-01", amount: 100000, type: "INVESTMENT" },
    ],
    requireExactPmsBoundaries: true,
    allowEstimatedPmsBoundaries: true,
  }));

  const row = report.investments.find((candidate) => candidate.assetClass === "PMS")!;
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 1000000);
  assert.equal(row.valuationEstimated, true);
  assert.equal(row.irrPct, null);
  assert.deepEqual(row.flows, [{ date: "2026-03-01", amount: -100000 }]);
  assert.equal(row.invested, 100000);
});

test("dashboard bridge uses prior PMS statement marks as labelled positions", async () => {
  const pms: GainsPortfolio = { id: "pms1", name: "Marcellus", type: "PMS", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [pms],
    snapshots: [
      { id: "ps1", portfolioId: "pms1", asOfDate: "2025-12-15", createdAt: new Date("2025-12-20"), totalValue: 1000000 },
      { id: "ps2", portfolioId: "pms1", asOfDate: "2026-06-20", createdAt: new Date("2026-06-25"), totalValue: 1100000 },
    ],
    requireExactPmsBoundaries: true,
    allowEstimatedPmsBoundaries: true,
  }));

  const row = report.investments.find((candidate) => candidate.assetClass === "PMS")!;
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 1000000);
  assert.equal(row.endValue, 1100000);
  assert.equal(row.startValuationDate, "2025-12-15");
  assert.equal(row.endValuationDate, "2026-06-20");
  assert.equal(row.valuationEstimated, true);
  assert.equal(row.gain, null);
  assert.equal(row.irrPct, null);
  assert.ok(report.warnings.some((warning) => warning.includes("bridge opening carries")));
  assert.ok(report.warnings.some((warning) => warning.includes("bridge closing carries")));
});

test("exact PMS boundaries remain strict without the bridge estimate opt-in", async () => {
  const pms: GainsPortfolio = { id: "pms1", name: "Marcellus", type: "PMS", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [pms],
    snapshots: [
      { id: "ps1", portfolioId: "pms1", asOfDate: "2025-12-15", createdAt: new Date("2025-12-20"), totalValue: 1000000 },
      { id: "ps2", portfolioId: "pms1", asOfDate: "2026-06-20", createdAt: new Date("2026-06-25"), totalValue: 1100000 },
    ],
    requireExactPmsBoundaries: true,
  }));

  const row = report.investments.find((candidate) => candidate.assetClass === "PMS")!;
  assert.equal(row.status, "unavailable");
  assert.equal(row.startValue, null);
  assert.equal(row.gain, null);
  assert.equal(row.irrPct, null);
  assert.ok(row.reasons.some((reason) => reason.includes(`not ${OPENING}`)));
  assert.ok(row.reasons.some((reason) => reason.includes("not 2026-06-30")));
});

test("dashboard bridge carries the prior PMS closing position despite later movements", async () => {
  const pms: GainsPortfolio = { id: "pms1", name: "Marcellus", type: "PMS", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [pms],
    snapshots: [
      { id: "ps1", portfolioId: "pms1", asOfDate: OPENING, createdAt: new Date("2026-01-02"), totalValue: 1000000 },
      { id: "ps2", portfolioId: "pms1", asOfDate: "2026-06-20", createdAt: new Date("2026-06-25"), totalValue: 1100000 },
    ],
    pmsCashFlows: [
      { portfolioId: "pms1", date: "2026-06-25", amount: 1, type: "OTHER_MOVEMENT" },
    ],
    requireExactPmsBoundaries: true,
    allowEstimatedPmsBoundaries: true,
  }));

  const row = report.investments.find((candidate) => candidate.assetClass === "PMS")!;
  assert.equal(row.status, "ok");
  assert.equal(row.endValue, 1100000);
  assert.equal(row.irrPct, null);
  assert.equal(row.valuationEstimated, true);
});

test("dashboard bridge refuses PMS re-import groups with conflicting currencies", async () => {
  const pmsInr: GainsPortfolio = { id: "pms1", name: "Marcellus", type: "PMS", currency: "INR", entityId: "e1" };
  const pmsUsd: GainsPortfolio = { id: "pms2", name: "marcellus", type: "PMS", currency: "USD", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [pmsInr, pmsUsd],
    snapshots: [
      { id: "ps1", portfolioId: "pms1", asOfDate: OPENING, createdAt: new Date("2026-01-02"), totalValue: 1000000 },
      { id: "ps2", portfolioId: "pms2", asOfDate: END, createdAt: new Date("2026-07-01"), totalValue: 1100000 },
    ],
    requireExactPmsBoundaries: true,
  }));

  const row = report.investments.find((candidate) => candidate.assetClass === "PMS")!;
  assert.equal(row.status, "unavailable");
  assert.ok(row.reasons.some((reason) => reason.includes("conflicting currencies")));
});

test("uncovered asset classes are listed as excluded, never valued", async () => {
  const pe: GainsPortfolio = { id: "pe1", name: "PE Fund", type: "PRIVATE_EQUITY", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [pe],
  }));
  assert.equal(report.investments.length, 0);
  assert.equal(report.excludedAssetClasses.length, 1);
  assert.equal(report.excludedAssetClasses[0].assetClass, "PRIVATE_EQUITY");
});

test("entity scope filters portfolios and trades", async () => {
  const other: GainsPortfolio = { id: "p9", name: "Other", type: "DIRECT_EQUITY", currency: "INR", entityId: "e2" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio, other],
    snapshots: [
      { id: "s1", portfolioId: "p1", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s2", portfolioId: "p1", asOfDate: END, createdAt: new Date("2026-07-01") },
      { id: "s8", portfolioId: "p9", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s9", portfolioId: "p9", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => {
      if (id === "s1") return [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 100000, entityId: "e1" })];
      if (id === "s2") return [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 110000, entityId: "e1" })];
      if (id === "s8") return [holding({ companyName: "Hidden", isin: "INE000000008", quantity: 5, currentValue: 5000, entityId: "e2" })];
      return [holding({ companyName: "Hidden", isin: "INE000000008", quantity: 5, currentValue: 6000, entityId: "e2" })];
    },
    matchesEntity: (entityId) => entityId === "e1",
  }));

  assert.equal(report.investments.length, 1);
  assert.equal(report.investments[0].name, "Acme Ltd");
});

test("PMS data beginning mid-period without recorded contributions is unavailable, never fabricated gain", async () => {
  // Reproduces the production artifact: statements begin inside the period,
  // no contribution history. The first statement date is data coverage, not
  // inception — the old behavior booked the full end value as "gain".
  const pms: GainsPortfolio = { id: "pms1", name: "Wallfort PMS", type: "PMS", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [pms],
    snapshots: [
      { id: "ps1", portfolioId: "pms1", asOfDate: "2026-04-30", createdAt: new Date("2026-05-02"), totalValue: 50000000 },
      { id: "ps2", portfolioId: "pms1", asOfDate: "2026-06-20", createdAt: new Date("2026-06-25"), totalValue: 55000000 },
    ],
    startDate: "2026-01-01",
    endDate: "2026-06-30",
  }));

  const row = report.investments.find((r) => r.assetClass === "PMS")!;
  assert.equal(row.status, "unavailable");
  assert.equal(row.gain, null);
  assert.ok(row.reasons.some((r) => r.includes("no recorded contributions")));
  const total = report.totals.find((t) => t.currency === "INR")!;
  assert.equal(total.gain, 0); // nothing measurable — never a fabricated 5.5 Cr gain
  assert.equal(total.complete, false);
});

test("PMS earliest in-period flow that is not a contribution does not prove inception", async () => {
  const pms: GainsPortfolio = { id: "pms1", name: "Roha PMS", type: "PMS", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [pms],
    snapshots: [
      { id: "ps1", portfolioId: "pms1", asOfDate: "2026-06-20", createdAt: new Date("2026-06-25"), totalValue: 900000 },
    ],
    pmsCashFlows: [
      // A withdrawal implies the fund already existed before it.
      { portfolioId: "pms1", date: "2026-03-01", amount: 100000, type: "WITHDRAWAL" },
    ],
  }));

  const row = report.investments.find((r) => r.assetClass === "PMS")!;
  assert.equal(row.status, "unavailable");
  assert.ok(row.reasons.some((r) => r.includes("inception cannot be verified")));
});

test("computePeriodCoverage reports per-class windows and unions PMS re-import rows", () => {
  const portfolios: GainsPortfolio[] = [
    { id: "p1", name: "Zerodha", type: "DIRECT_EQUITY", currency: "INR", entityId: "e1" },
    { id: "p2", name: "HDFC Sec", type: "DIRECT_EQUITY", currency: "INR", entityId: "e2" },
    // Same PMS fund split across two portfolio rows by repeated imports.
    { id: "pmsA", name: "Girik PMS", type: "PMS", currency: "INR", entityId: "e1" },
    { id: "pmsB", name: "girik pms", type: "PMS", currency: "INR", entityId: "e1" },
    { id: "out", name: "Other Entity PMS", type: "PMS", currency: "INR", entityId: "e9" },
  ];
  const snapshots = [
    { id: "s1", portfolioId: "p1", asOfDate: "28-Feb-2026", createdAt: new Date("2026-03-01") },
    { id: "s2", portfolioId: "p1", asOfDate: "2026-08-17", createdAt: new Date("2026-08-18") },
    { id: "s3", portfolioId: "p2", asOfDate: "2026-04-10", createdAt: new Date("2026-04-11") },
    { id: "s4", portfolioId: "pmsA", asOfDate: "2026-05-31", createdAt: new Date("2026-06-02") },
    { id: "s5", portfolioId: "pmsB", asOfDate: "2026-07-31", createdAt: new Date("2026-08-02") },
    { id: "s6", portfolioId: "out", asOfDate: "2026-01-31", createdAt: new Date("2026-02-01") },
  ];
  const scope = (entityId: string | null | undefined) => entityId !== "e9";
  const windows = computePeriodCoverage(portfolios, snapshots, (id) => scope(id));

  const equity = windows.find((w) => w.assetClass === "DIRECT_EQUITY")!;
  assert.equal(equity.groupCount, 2);
  assert.equal(equity.firstData, "2026-02-28"); // dd-MMM-yyyy statement dates parse, never sort lexically
  assert.equal(equity.fullFrom, "2026-04-10");  // both accounts covered only from the later first
  assert.equal(equity.lastData, "2026-08-17");

  const pms = windows.find((w) => w.assetClass === "PMS")!;
  assert.equal(pms.groupCount, 1); // two rows, one fund; out-of-scope entity excluded
  assert.equal(pms.firstData, "2026-05-31");
  assert.equal(pms.fullFrom, "2026-05-31");
  assert.equal(pms.lastData, "2026-07-31");
});

test("computePeriodCoverage marks a class with an undated account as never fully covered", () => {
  const portfolios: GainsPortfolio[] = [
    { id: "p1", name: "Zerodha", type: "DIRECT_EQUITY", currency: "INR", entityId: "e1" },
    { id: "p2", name: "Empty Broker", type: "DIRECT_EQUITY", currency: "INR", entityId: "e1" },
  ];
  const snapshots = [
    { id: "s1", portfolioId: "p1", asOfDate: "2026-02-28", createdAt: new Date("2026-03-01") },
  ];
  const windows = computePeriodCoverage(portfolios, snapshots, () => true);
  const equity = windows.find((w) => w.assetClass === "DIRECT_EQUITY")!;
  assert.equal(equity.firstData, "2026-02-28");
  assert.equal(equity.fullFrom, null);
});

test("name-only holding falls back to its in-window statement value, but never a stale one", async () => {
  // A statement 3 days before the boundary is as fresh as a price 3 days
  // before the boundary — a name-only row (no ISIN, no ticker) must not be
  // reported unavailable when its own statement carries the value.
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio],
    snapshots: [
      { id: "s1", portfolioId: "p1", asOfDate: "2025-12-28", createdAt: new Date("2025-12-29") },
      { id: "s2", portfolioId: "p1", asOfDate: "2026-06-27", createdAt: new Date("2026-06-28") },
    ],
    getHoldings: async () => [
      holding({ companyName: "Astec Crop Care", quantity: 100, currentValue: 80000 }),
    ],
    valueHolding: async () => null, // no identifier → no market price
  }));

  const row = report.investments.find((r) => r.name === "Astec Crop Care")!;
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 80000);
  assert.equal(row.endValue, 80000);

  // The same holding with only a statement OUTSIDE the window stays failed at
  // the portfolio level — the fallback never widens the staleness rules.
  const stale = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio],
    snapshots: [
      { id: "s1", portfolioId: "p1", asOfDate: "2025-11-30", createdAt: new Date("2025-12-01") },
      { id: "s2", portfolioId: "p1", asOfDate: "2026-06-27", createdAt: new Date("2026-06-28") },
    ],
    getHoldings: async () => [
      holding({ companyName: "Astec Crop Care", quantity: 100, currentValue: 80000 }),
    ],
    valueHolding: async () => null,
  }));
  const staleRow = stale.investments.find((r) => r.name === "Astec Crop Care")!;
  assert.equal(staleRow.status, "unavailable");
});

test("PMS fund split across re-import rows is one investment with unioned statements and flows", async () => {
  // Each statement import creates a NEW portfolio row for the same fund; the
  // report must union them (name+entity) or boundaries and flows split across
  // rows would each look partial/unavailable.
  const rowA: GainsPortfolio = { id: "pmsA", name: "Girik PMS", type: "PMS", currency: "INR", entityId: "e1" };
  const rowB: GainsPortfolio = { id: "pmsB", name: "girik pms", type: "PMS", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [rowA, rowB],
    snapshots: [
      { id: "sa", portfolioId: "pmsA", asOfDate: OPENING, createdAt: new Date("2026-01-02"), totalValue: 1000000 },
      { id: "sb", portfolioId: "pmsB", asOfDate: END, createdAt: new Date("2026-07-01"), totalValue: 1150000 },
      // Re-imported duplicate of the same statement date — newer import wins.
      { id: "sb2", portfolioId: "pmsA", asOfDate: END, createdAt: new Date("2026-06-30"), totalValue: 999 },
    ],
    pmsCashFlows: [
      { portfolioId: "pmsA", date: "2026-03-01", amount: 100000, type: "INVESTMENT" },
    ],
  }));

  const pmsRows = report.investments.filter((r) => r.assetClass === "PMS");
  assert.equal(pmsRows.length, 1); // one fund, not one row per import
  const fund = pmsRows[0];
  assert.equal(fund.status, "ok");
  assert.equal(fund.startValue, 1000000);
  assert.equal(fund.endValue, 1150000); // newest import of the END statement wins
  assert.equal(fund.invested, 100000);
  assert.equal(fund.gain, 1150000 - 1000000 - 100000);
});

// ─── Drill-down dimensions: per-entity and per-account rows ─────────────────

test("rows carry entity and account dimensions with resolved names", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio],
    entities: [{ id: "e1", name: "Ramesh" }],
    snapshots: [
      { id: "s1", portfolioId: "p1", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s2", portfolioId: "p1", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => id === "s1"
      ? [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 100000 })]
      : [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 120000 })],
  }));

  const row = report.investments[0];
  assert.equal(row.entityId, "e1");        // falls back to the portfolio's entity
  assert.equal(row.entityName, "Ramesh");
  assert.equal(row.accountId, "p1");
  assert.equal(row.accountName, "Zerodha");
});

test("holding-level entity tags split one account's rows per entity, and subset aggregates match", async () => {
  // One joint broker account; the statement tags each holding with its owner.
  const joint: GainsPortfolio = { id: "pj", name: "Joint Zerodha", type: "DIRECT_EQUITY", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [joint],
    entities: [{ id: "e1", name: "Ramesh" }, { id: "e2", name: "Suresh" }],
    snapshots: [
      { id: "s1", portfolioId: "pj", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s2", portfolioId: "pj", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => id === "s1"
      ? [
        holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 100000, entityId: "e1" }),
        holding({ companyName: "Bharat Co", isin: "INE000000002", quantity: 10, currentValue: 50000, entityId: "e2" }),
      ]
      : [
        holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 120000, entityId: "e1" }),
        holding({ companyName: "Bharat Co", isin: "INE000000002", quantity: 10, currentValue: 56000, entityId: "e2" }),
      ],
  }));

  assert.equal(report.investments.length, 2);
  const ramesh = report.investments.filter((r) => r.entityId === "e1");
  const suresh = report.investments.filter((r) => r.entityId === "e2");
  assert.equal(ramesh.length, 1);
  assert.equal(suresh.length, 1);
  assert.equal(ramesh[0].entityName, "Ramesh");
  assert.equal(suresh[0].gain, 6000);

  // Same-rows rule: a per-entity aggregate over exactly the filtered rows.
  const rameshAgg = aggregatePeriodRows(ramesh, "DIRECT_EQUITY", "INR", report.openingDate, report.endDate);
  assert.equal(rameshAgg.gain, 20000);
  assert.equal(rameshAgg.startValue, 100000);
  assert.equal(rameshAgg.investmentCount, 1);
  assert.equal(rameshAgg.complete, true);
  // Class aggregate equals the sum of the per-entity aggregates.
  const classAgg = report.assetClasses.find((c) => c.assetClass === "DIRECT_EQUITY")!;
  const sureshAgg = aggregatePeriodRows(suresh, "DIRECT_EQUITY", "INR", report.openingDate, report.endDate);
  assert.equal(classAgg.gain, rameshAgg.gain + sureshAgg.gain);
  assert.equal(classAgg.startValue, rameshAgg.startValue + sureshAgg.startValue);
});

test("same stock in two accounts yields one row per account; flows attach by account", async () => {
  const acctA: GainsPortfolio = { id: "pa", name: "Zerodha", type: "DIRECT_EQUITY", currency: "INR", entityId: "e1" };
  const acctB: GainsPortfolio = { id: "pb", name: "HDFC Sec", type: "DIRECT_EQUITY", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [acctA, acctB],
    snapshots: [
      { id: "sa1", portfolioId: "pa", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "sa2", portfolioId: "pa", asOfDate: END, createdAt: new Date("2026-07-01") },
      { id: "sb1", portfolioId: "pb", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "sb2", portfolioId: "pb", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => {
      if (id === "sa1") return [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 100000 })];
      if (id === "sa2") return [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 110000 })];
      if (id === "sb1") return [];
      return [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 50, currentValue: 60000 })];
    },
    // Buy happened in account B only — it must not touch account A's row.
    tradeTransactions: [{
      portfolioId: "pb", action: "BUY", name: "Acme Ltd", isin: "INE000000001",
      assetType: "equity", amount: 55000, charges: 0, currency: "INR", tradeDate: "2026-03-01",
    }],
  }));

  const rows = report.investments.filter((r) => r.name === "Acme Ltd");
  assert.equal(rows.length, 2);
  const rowA = rows.find((r) => r.accountId === "pa")!;
  const rowB = rows.find((r) => r.accountId === "pb")!;
  assert.equal(rowA.invested, 0);
  assert.equal(rowA.gain, 10000);
  assert.equal(rowB.invested, 55000);
  assert.equal(rowB.gain, 60000 - 55000);
  assert.equal(rowA.accountName, "Zerodha");
  assert.equal(rowB.accountName, "HDFC Sec");
});

test("trade without an entity tag attaches to the account's unique statement row", async () => {
  // The statement tags the holding with e2, but the trade row carries no
  // entity — the flow must still land on the same investment row.
  const joint: GainsPortfolio = { id: "pj", name: "Joint", type: "DIRECT_EQUITY", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [joint],
    snapshots: [
      { id: "s1", portfolioId: "pj", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s2", portfolioId: "pj", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => id === "s1"
      ? [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 100000, entityId: "e2" })]
      : [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 120, currentValue: 130000, entityId: "e2" })],
    tradeTransactions: [{
      portfolioId: "pj", action: "BUY", name: "Acme Ltd", isin: "INE000000001",
      assetType: "equity", amount: 10000, charges: 0, currency: "INR", tradeDate: "2026-03-01",
    }],
  }));

  assert.equal(report.investments.length, 1);
  const row = report.investments[0];
  assert.equal(row.entityId, "e2");
  assert.equal(row.invested, 10000);
  assert.equal(row.gain, 130000 - 100000 - 10000);
});

test("entity re-tag between boundary statements never fabricates gain", async () => {
  // Same stock, same account: tagged e1 at the start, e2 at the end, no
  // trades. Neither side is measurable — the e2 row starting from zero would
  // otherwise book the entire value as gain.
  const joint: GainsPortfolio = { id: "pj", name: "Joint", type: "DIRECT_EQUITY", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [joint],
    entities: [{ id: "e1", name: "Ramesh" }, { id: "e2", name: "Suresh" }],
    snapshots: [
      { id: "s1", portfolioId: "pj", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s2", portfolioId: "pj", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => id === "s1"
      ? [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 100000, entityId: "e1" })]
      : [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 120000, entityId: "e2" })],
  }));

  const rows = report.investments.filter((r) => r.name === "Acme Ltd");
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(row.status, "unavailable");
    assert.ok(row.reasons.some((r) => r.includes("entity attribution changed")));
  }
  const total = report.totals.find((t) => t.currency === "INR")!;
  assert.equal(total.gain, 0); // never a fabricated 1.2L gain
  assert.equal(total.complete, false);
});

test("PMS rows carry the fund as account and the owning entity", async () => {
  const pms: GainsPortfolio = { id: "pms1", name: "Marcellus", type: "PMS", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [pms],
    entities: [{ id: "e1", name: "Ramesh" }],
    snapshots: [
      { id: "ps1", portfolioId: "pms1", asOfDate: OPENING, createdAt: new Date("2026-01-02"), totalValue: 1000000 },
      { id: "ps2", portfolioId: "pms1", asOfDate: END, createdAt: new Date("2026-07-01"), totalValue: 1100000 },
    ],
  }));

  const row = report.investments.find((r) => r.assetClass === "PMS")!;
  assert.equal(row.entityId, "e1");
  assert.equal(row.entityName, "Ramesh");
  assert.equal(row.accountId, "pms1");
  assert.equal(row.accountName, "Marcellus");
});

test("unavailable rows keep their dimensions so no filter can hide incompleteness", async () => {
  const acctA: GainsPortfolio = { id: "pa", name: "Zerodha", type: "DIRECT_EQUITY", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [acctA],
    entities: [{ id: "e1", name: "Ramesh" }],
    snapshots: [
      { id: "s1", portfolioId: "pa", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s2", portfolioId: "pa", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => id === "s1"
      ? [holding({ companyName: "Ghost Ltd", isin: "INE000000004", quantity: 10, currentValue: 10000 })]
      : [],
  }));

  const row = report.investments.find((r) => r.name === "Ghost Ltd")!;
  assert.equal(row.status, "unavailable");
  assert.equal(row.entityId, "e1");
  assert.equal(row.accountId, "pa");
  // Aggregating the entity's filtered rows still counts the unavailable one.
  const agg = aggregatePeriodRows(
    report.investments.filter((r) => r.entityId === "e1"),
    "DIRECT_EQUITY", "INR", report.openingDate, report.endDate,
  );
  assert.equal(agg.excludedCount, 1);
  assert.equal(agg.complete, false);
});

test("same ISIN held by two entities in one account stays two positions with per-entity values", async () => {
  // The essential shared-account case: identical security, two owners, one
  // broker account. Boundary collection must never sum the owners' values
  // under whichever entity tag came first.
  const joint: GainsPortfolio = { id: "pj", name: "Joint Zerodha", type: "DIRECT_EQUITY", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [joint],
    entities: [{ id: "e1", name: "Ramesh" }, { id: "e2", name: "Suresh" }],
    snapshots: [
      { id: "s1", portfolioId: "pj", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s2", portfolioId: "pj", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => id === "s1"
      ? [
        holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 100000, entityId: "e1" }),
        holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 40, currentValue: 40000, entityId: "e2" }),
      ]
      : [
        holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 120000, entityId: "e1" }),
        holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 40, currentValue: 44000, entityId: "e2" }),
      ],
  }));

  const rows = report.investments.filter((r) => r.name === "Acme Ltd");
  assert.equal(rows.length, 2);
  const ramesh = rows.find((r) => r.entityId === "e1")!;
  const suresh = rows.find((r) => r.entityId === "e2")!;
  assert.equal(ramesh.startValue, 100000);
  assert.equal(ramesh.endValue, 120000);
  assert.equal(ramesh.gain, 20000);
  assert.equal(suresh.startValue, 40000);
  assert.equal(suresh.endValue, 44000);
  assert.equal(suresh.gain, 4000);
  // Per-entity aggregates and the class total agree with the split.
  const rameshAgg = aggregatePeriodRows(
    report.investments.filter((r) => r.entityId === "e1"),
    "DIRECT_EQUITY", "INR", report.openingDate, report.endDate,
  );
  assert.equal(rameshAgg.gain, 20000);
  const classAgg = report.assetClasses.find((c) => c.assetClass === "DIRECT_EQUITY")!;
  assert.equal(classAgg.gain, 24000);
  assert.equal(classAgg.startValue, 140000);
  assert.equal(classAgg.investmentCount, 2);
});

test("entity-tagged trade on a shared-ISIN joint holding attaches to the right owner only", async () => {
  const joint: GainsPortfolio = { id: "pj", name: "Joint Zerodha", type: "DIRECT_EQUITY", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [joint],
    entities: [{ id: "e1", name: "Ramesh" }, { id: "e2", name: "Suresh" }],
    snapshots: [
      { id: "s1", portfolioId: "pj", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s2", portfolioId: "pj", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => id === "s1"
      ? [
        holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 100000, entityId: "e1" }),
        holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 40, currentValue: 40000, entityId: "e2" }),
      ]
      : [
        holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 110000, entityId: "e1" }),
        holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 60, currentValue: 66000, entityId: "e2" }),
      ],
    tradeTransactions: [{
      portfolioId: "pj", action: "BUY", name: "Acme Ltd", isin: "INE000000001",
      assetType: "equity", amount: 20000, charges: 0, currency: "INR",
      tradeDate: "2026-03-01", entityId: "e2",
    }],
  }));

  const rows = report.investments.filter((r) => r.name === "Acme Ltd");
  assert.equal(rows.length, 2);
  const ramesh = rows.find((r) => r.entityId === "e1")!;
  const suresh = rows.find((r) => r.entityId === "e2")!;
  assert.equal(ramesh.invested, 0);
  assert.equal(ramesh.gain, 10000);
  assert.equal(suresh.invested, 20000);
  assert.equal(suresh.gain, 66000 - 40000 - 20000);
});

test("untagged trade while two entities hold the same ISIN forces both positions unavailable", async () => {
  // Attributing the flow to either owner would be a guess: one row would
  // show a value jump with no flow (fake gain), the other a flow with no
  // value change (fake loss). Both go explicitly unavailable instead.
  const joint: GainsPortfolio = { id: "pj", name: "Joint Zerodha", type: "DIRECT_EQUITY", currency: "INR", entityId: "e1" };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [joint],
    entities: [{ id: "e1", name: "Ramesh" }, { id: "e2", name: "Suresh" }],
    snapshots: [
      { id: "s1", portfolioId: "pj", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s2", portfolioId: "pj", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => id === "s1"
      ? [
        holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 100000, entityId: "e1" }),
        holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 40, currentValue: 40000, entityId: "e2" }),
      ]
      : [
        holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 120, currentValue: 132000, entityId: "e1" }),
        holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 40, currentValue: 44000, entityId: "e2" }),
      ],
    tradeTransactions: [{
      portfolioId: "pj", action: "BUY", name: "Acme Ltd", isin: "INE000000001",
      assetType: "equity", amount: 20000, charges: 0, currency: "INR", tradeDate: "2026-03-01",
    }],
  }));

  const rows = report.investments.filter((r) => r.name === "Acme Ltd");
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(row.status, "unavailable");
    assert.ok(row.reasons.some((r) => r.includes("no entity attribution")));
  }
  const total = report.totals.find((t) => t.currency === "INR");
  // Nothing measurable → no fabricated gain anywhere.
  if (total) {
    assert.equal(total.gain, 0);
    assert.equal(total.complete, false);
  }
});

test("exactly linked foreign-currency history flow cannot be mixed with INR boundaries", async () => {
  const withId = (id: string, value: number, quantity: number) =>
    ({ ...holding({
      companyName: "DBS Overseas Stock", isin: "US0000000001", ticker: "DBS",
      quantity, currentValue: value, currency: "INR", rawRowJson: { nativeCurrency: "USD" },
    }), id } as GainsHolding);
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio],
    snapshots: [
      { id: "s1", portfolioId: "p1", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s2", portfolioId: "p1", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => id === "s1"
      ? [withId("holding-dbs", 80000, 10)]
      : [withId("holding-dbs", 160000, 20)],
    tradeTransactions: [{
      id: "dbs-buy", portfolioId: "p1", entityId: "e1", action: "BUY",
      name: "DBS Overseas Stock",
      assetType: "equity", amount: 1000, currency: "USD", tradeDate: "2026-03-01",
      entryMode: "HISTORY_ONLY", appliedHoldingId: "holding-dbs",
    }],
  }));

  assert.equal(report.investments.length, 2);
  assert.deepEqual(report.investments.map((row) => row.currency).sort(), ["INR", "USD"]);
  for (const row of report.investments) {
    assert.equal(row.status, "unavailable");
    assert.equal(row.gain, null);
    assert.equal(row.irrPct, null);
    assert.ok(row.reasons.some((reason) =>
      reason.includes("currency") && reason.includes("no dated FX normalization")));
  }
  assert.equal(report.totals.find((row) => row.currency === "INR")?.complete, false);
  assert.equal(report.totals.find((row) => row.currency === "USD")?.complete, false);
});

test("currency guard is exact and scoped, while normalized INR flows remain unchanged", async () => {
  const otherPortfolio: GainsPortfolio = {
    id: "p2", name: "Other account", type: "DIRECT_EQUITY", currency: "INR", entityId: "e2",
  };
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio, otherPortfolio],
    snapshots: [
      { id: "p1s1", portfolioId: "p1", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "p1s2", portfolioId: "p1", asOfDate: END, createdAt: new Date("2026-07-01") },
      { id: "p2s1", portfolioId: "p2", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "p2s2", portfolioId: "p2", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => id.endsWith("s1")
      ? [holding({ companyName: "Same Security", isin: "US0000000002", quantity: 10, currentValue: 80000 })]
      : [holding({ companyName: "Same Security", isin: "US0000000002", quantity: 20, currentValue: 170000 })],
    tradeTransactions: [
      {
        portfolioId: "p1", entityId: "e1", action: "BUY", name: "Same Security",
        isin: "US0000000002", assetType: "equity", amount: 80000, currency: "INR",
        tradeDate: "2026-03-01",
      },
      {
        portfolioId: "p2", entityId: "e1", action: "BUY", name: "Same Security",
        isin: "US0000000002", assetType: "equity", amount: 1000, currency: "USD",
        tradeDate: "2026-03-01",
      },
    ],
  }));

  const p1 = report.investments.find((row) => row.accountId === "p1")!;
  assert.equal(p1.status, "ok");
  assert.equal(p1.invested, 80000);
  assert.equal(p1.gain, 10000);
  const p2Boundary = report.investments.find((row) =>
    row.accountId === "p2" && row.entityId === "e2" && row.currency === "INR")!;
  assert.equal(p2Boundary.status, "ok");
  assert.ok(!p2Boundary.reasons.some((reason) => reason.includes("currency")),
    "a different transaction entity must not poison the account owner's boundary row");
});

test("currency guard ignores name-only matches, out-of-period flows, and reversed pairs", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio],
    snapshots: [
      { id: "s1", portfolioId: "p1", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s2", portfolioId: "p1", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => [holding({
      companyName: "Shared Name", quantity: 10,
      currentValue: id === "s1" ? 80000 : 90000,
    })],
    tradeTransactions: [
      {
        portfolioId: "p1", entityId: "e1", action: "BUY", name: "Shared Name",
        assetType: "equity", amount: 1000, currency: "USD", tradeDate: "2026-03-01",
      },
      {
        portfolioId: "p1", entityId: "e1", action: "BUY", name: "Shared Name",
        ticker: "OUT", assetType: "equity", amount: 1000, currency: "USD", tradeDate: "2025-12-01",
      },
      {
        id: "reversed", portfolioId: "p1", entityId: "e1", action: "BUY", name: "Shared Name",
        ticker: "REV", assetType: "equity", amount: 1000, currency: "USD", tradeDate: "2026-04-01",
      },
      {
        portfolioId: "p1", entityId: "e1", action: "SELL", name: "Shared Name",
        ticker: "REV", assetType: "equity", amount: -1000, currency: "USD", tradeDate: "2026-04-01",
        reversalOfTransactionId: "reversed",
      },
    ],
  }));

  const boundary = report.investments.find((row) => row.currency === "INR")!;
  assert.equal(boundary.status, "ok");
  assert.equal(boundary.gain, 10000);
  assert.equal(boundary.irrPct == null, false);
});

test("currency guard covers every non-zero monetary action consumed by the flow engine", async () => {
  for (const action of ["SUBSCRIPTION", "REDEMPTION", "INTEREST", "FEE"]) {
    const report = await buildPeriodPerformanceReport(baseOptions({
      portfolios: [equityPortfolio],
      snapshots: [
        { id: "s1", portfolioId: "p1", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
        { id: "s2", portfolioId: "p1", asOfDate: END, createdAt: new Date("2026-07-01") },
      ],
      getHoldings: async (id) => [holding({
        companyName: "DBS Monetary Action", isin: "US0000000003", quantity: id === "s1" ? 10 : 20,
        currentValue: id === "s1" ? 80000 : 160000, currency: "INR",
      })],
      tradeTransactions: [{
        portfolioId: "p1", entityId: "e1", action, name: "DBS Monetary Action",
        isin: "US0000000003", assetType: "equity", amount: 1000, currency: "USD",
        tradeDate: "2026-03-01",
      }],
    }));

    const inr = report.investments.find((row) => row.currency === "INR")!;
    const usd = report.investments.find((row) => row.currency === "USD")!;
    assert.equal(inr.status, "unavailable", `${action} must block the INR boundary row`);
    assert.equal(usd.status, "unavailable", `${action} must block the USD flow row`);
    assert.equal(inr.gain, null);
    assert.equal(inr.irrPct, null);
    assert.equal(report.totals.find((row) => row.currency === "INR")?.complete, false);
  }
});

test("zero-cash splits do not trigger the currency guard", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio],
    snapshots: [
      { id: "s1", portfolioId: "p1", asOfDate: OPENING, createdAt: new Date("2026-01-02") },
      { id: "s2", portfolioId: "p1", asOfDate: END, createdAt: new Date("2026-07-01") },
    ],
    getHoldings: async (id) => [holding({
      companyName: "Split Stock", isin: "US0000000004", quantity: id === "s1" ? 10 : 20,
      currentValue: id === "s1" ? 80000 : 90000, currency: "INR",
    })],
    tradeTransactions: [{
      portfolioId: "p1", entityId: "e1", action: "SPLIT", name: "Split Stock",
      isin: "US0000000004", assetType: "equity", amount: 0, currency: "USD",
      tradeDate: "2026-03-01",
    }],
  }));

  const row = report.investments.find((investment) => investment.currency === "INR")!;
  assert.equal(row.status, "ok");
  assert.equal(row.gain, 10000);
});

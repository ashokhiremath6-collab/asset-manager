import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildPeriodPerformanceReport,
  type PeriodPerformanceOptions,
} from "./period-performance";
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
        holding({ companyName: "Unpriceable", isin: "INE000000006", quantity: 10, currentValue: 5000 }),
      ]
      : [
        holding({ companyName: "Priceable", isin: "INE000000005", quantity: 100, currentValue: 99000 }),
        holding({ companyName: "Unpriceable", isin: "INE000000006", quantity: 10, currentValue: 6000 }),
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

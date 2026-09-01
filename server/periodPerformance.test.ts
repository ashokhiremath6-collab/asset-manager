import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildPeriodPerformanceReport,
  computePeriodCoverage,
  reconstructSnapshotHoldingsAtAsOf,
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

test("dashboard reconstruction does not double-count a buy already applied on or before as-of", () => {
  const initial = holding({ companyName: "Acme", isin: "INE000000001", quantity: 15, currentValue: 1_000 });
  const result = reconstructSnapshotHoldingsAtAsOf([initial], equityPortfolio, "selected", "2026-09-01", [
    { portfolioId: "p1", appliedSnapshotId: "selected", entityId: "e1", action: "BUY", name: "Acme", isin: "INE000000001", quantity: 5, tradeDate: "2026-09-01", currency: "INR" },
  ]);
  assert.equal(result[0].holding.quantity, 15);
  assert.equal(result[0].carried, false);
});

test("dashboard reconstruction undoes future sell and buy effects", () => {
  const sell = reconstructSnapshotHoldingsAtAsOf(
    [holding({ companyName: "Acme", isin: "INE000000001", quantity: 6 })],
    equityPortfolio, "selected", "2026-09-01",
    [{ portfolioId: "p1", appliedSnapshotId: "selected", entityId: "e1", action: "SELL", name: "Acme", isin: "INE000000001", quantity: 4, tradeDate: "2026-09-02", currency: "INR" }],
  );
  const buy = reconstructSnapshotHoldingsAtAsOf(
    [holding({ companyName: "Acme", isin: "INE000000001", quantity: 14 })],
    equityPortfolio, "selected", "2026-09-01",
    [{ portfolioId: "p1", appliedSnapshotId: "selected", entityId: "e1", action: "BUY", name: "Acme", isin: "INE000000001", quantity: 4, tradeDate: "2026-09-02", currency: "INR" }],
  );
  assert.equal(sell[0].holding.quantity, 10);
  assert.equal(buy[0].holding.quantity, 10);
});

test("dashboard reconstruction undoes independent future reversal effects in reverse order", () => {
  const initial = holding({ companyName: "Acme", isin: "INE000000001", quantity: 10 });
  const result = reconstructSnapshotHoldingsAtAsOf([initial], equityPortfolio, "selected", "2026-09-01", [
    { id: "sell", portfolioId: "p1", appliedSnapshotId: "selected", entityId: "e1", action: "SELL", name: "Acme", isin: "INE000000001", quantity: 4, tradeDate: "2026-09-02", currency: "INR", createdAt: "2026-09-02T10:00:00Z" },
    { portfolioId: "p1", appliedSnapshotId: "selected", entityId: "e1", action: "BUY", name: "Acme", isin: "INE000000001", quantity: 4, reversalOfTransactionId: "sell", tradeDate: "2026-09-03", currency: "INR", createdAt: "2026-09-03T10:00:00Z" },
  ]);
  assert.equal(result[0].holding.quantity, 10);
  assert.equal(result[0].carried, false);
});

test("ambiguous activity retains the canonical statement position rather than zeroing it", () => {
  const result = reconstructSnapshotHoldingsAtAsOf([
    holding({ companyName: "Acme", isin: "INE000000001", entityId: "e1", quantity: 10, currentValue: 1_000 }),
    holding({ companyName: "Acme", isin: "INE000000001", entityId: "e2", quantity: 20, currentValue: 2_000 }),
  ], { ...equityPortfolio, entityId: null }, "selected", "2026-09-01", [
    { portfolioId: "p1", appliedSnapshotId: "selected", action: "SELL", name: "Acme", isin: "INE000000001", quantity: 2, tradeDate: "2026-09-02", currency: "INR" },
  ]);
  assert.deepEqual(result.map(row => row.holding.quantity), [10, 20]);
  assert.ok(result.every(row => row.carried));
});

test("transaction applied to another mutable snapshot is ignored", () => {
  const result = reconstructSnapshotHoldingsAtAsOf(
    [holding({ companyName: "Acme", isin: "INE000000001", quantity: 6 })],
    equityPortfolio, "selected", "2026-09-01",
    [{ portfolioId: "p1", appliedSnapshotId: "another", entityId: "e1", action: "SELL", name: "Acme", isin: "INE000000001", quantity: 4, tradeDate: "2026-09-02", currency: "INR" }],
  );
  assert.equal(result[0].holding.quantity, 6);
});

test("future full sale restores an exact-identity transaction-basis holding", () => {
  const result = reconstructSnapshotHoldingsAtAsOf([], equityPortfolio, "selected", "2026-09-01", [
    {
      portfolioId: "p1", appliedSnapshotId: "selected", appliedHoldingId: "deleted",
      entityId: "e1", action: "SELL", name: "Acme", isin: "INE000000001",
      quantity: 4, amount: 400, tradeDate: "2026-09-02", currency: "INR",
    },
  ]);
  assert.equal(result.length, 1);
  assert.equal(result[0].holding.quantity, 4);
  assert.equal(result[0].holding.currentValue, 400);
  assert.equal(result[0].carried, true);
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

test("authorized opening baseline deems latest imported positions present without synthesizing trades", async () => {
  const foreignPortfolio: GainsPortfolio = {
    id: "lrs", name: "DBS LRS", type: "FOREIGN_STOCKS", currency: "USD", entityId: "e1",
  };
  const report = await buildPeriodPerformanceReport(baseOptions({
    startDate: "2026-08-26",
    endDate: "2026-08-31",
    portfolios: [foreignPortfolio],
    snapshots: [
      { id: "old", portfolioId: "lrs", asOfDate: "2026-08-14", createdAt: new Date("2026-08-15") },
      { id: "shown", portfolioId: "lrs", asOfDate: "2026-08-28", createdAt: new Date("2026-08-29") },
    ],
    getHoldings: async (id) => id === "shown"
      ? [holding({ companyName: "Private statement-priced fund", quantity: 10, currentValue: 5000, currency: "USD" })]
      : [],
    authorizedOpeningBaseline: {
      date: "2026-08-25",
      snapshotThroughDate: "2026-08-31",
      carryUnchangedThroughDate: "2026-08-31",
    },
  }));

  assert.equal(report.openingDate, "2026-08-25");
  assert.equal(report.investments.length, 1);
  assert.equal(report.investments[0].status, "ok");
  assert.equal(report.investments[0].startValue, 5000);
  assert.equal(report.investments[0].endValue, 5000);
  assert.equal(report.investments[0].invested, 0);
  assert.equal(report.investments[0].withdrawn, 0);
  assert.equal(report.investments[0].gain, 0);
});

test("authorized opening baseline does not replay pre-cutover name-only activity across owners", async () => {
  const sharedPortfolio: GainsPortfolio = {
    id: "shared-equity", name: "Direct Equity", type: "DIRECT_EQUITY", currency: "INR", entityId: null,
  };
  const report = await buildPeriodPerformanceReport(baseOptions({
    startDate: "2026-08-26",
    endDate: "2026-08-31",
    portfolios: [sharedPortfolio],
    snapshots: [{
      id: "old-shown", portfolioId: "shared-equity", asOfDate: "2026-03-08",
      createdAt: new Date("2026-08-25"),
    }],
    getHoldings: async () => [
      holding({ companyName: "Shared Company Ltd.", entityId: "e1", quantity: 100, currentValue: 10_000 }),
      holding({ companyName: "Shared Company Ltd.", entityId: "e2", quantity: 200, currentValue: 20_000 }),
      holding({ companyName: "Shared Company Ltd.", entityId: "e3", quantity: 300, currentValue: 30_000 }),
    ],
    tradeTransactions: [{
      portfolioId: "shared-equity",
      entityId: "e1",
      action: "SELL",
      name: "Shared Company Ltd.",
      assetType: "equity",
      quantity: 10,
      amount: 1_000,
      currency: "INR",
      tradeDate: "2026-08-07",
    }],
    authorizedOpeningBaseline: {
      date: "2026-08-25",
      snapshotThroughDate: "2026-08-31",
      carryUnchangedThroughDate: "2026-08-31",
    },
  }));

  assert.equal(report.investments.length, 3);
  assert.deepEqual(report.investments.map((row) => row.status), ["ok", "ok", "ok"]);
  assert.equal(report.assetClasses[0].excludedCount, 0);
  assert.equal(report.assetClasses[0].startValue, 60_000);
  assert.equal(report.assetClasses[0].endValue, 60_000);
});

test("authorized opening baseline composes each owner's newest eligible shared snapshot", async () => {
  const sharedPortfolio: GainsPortfolio = {
    id: "shared-equity", name: "Direct Equity", type: "DIRECT_EQUITY", currency: "INR", entityId: null,
  };
  const report = await buildPeriodPerformanceReport(baseOptions({
    startDate: "2026-08-26",
    endDate: "2026-08-31",
    portfolios: [sharedPortfolio],
    snapshots: [
      { id: "new-owner-upload", portfolioId: "shared-equity", asOfDate: "2026-08-25", createdAt: new Date("2026-08-26") },
      { id: "older-shared-upload", portfolioId: "shared-equity", asOfDate: "2026-08-20", createdAt: new Date("2026-08-21") },
    ],
    getHoldings: async (snapshotId) => snapshotId === "new-owner-upload"
      ? [holding({ companyName: "New B", entityId: "e2", isin: "INE000000002", quantity: 2, currentValue: 20_000 })]
      : [
          holding({ companyName: "Current A", entityId: "e1", isin: "INE000000001", quantity: 1, currentValue: 15_000 }),
          holding({ companyName: "Stale B", entityId: "e2", isin: "INE000000002", quantity: 1, currentValue: 8_000 }),
        ],
    authorizedOpeningBaseline: {
      date: "2026-08-25",
      snapshotThroughDate: "2026-08-31",
      carryUnchangedThroughDate: "2026-08-31",
    },
  }));

  assert.deepEqual(
    report.investments.map((row) => [row.entityId, row.name, row.startValue]).sort(),
    [["e1", "Current A", 15_000], ["e2", "New B", 20_000]],
  );
  assert.equal(report.assetClasses[0].startValue, 35_000);
  assert.equal(report.assetClasses[0].endValue, 35_000);
});

test("authorized opening baseline treats displayed PMS value as unchanged opening position", async () => {
  const pms: GainsPortfolio = {
    id: "pms-1", name: "Mandate", type: "PMS", currency: "INR", entityId: "e1",
  };
  const report = await buildPeriodPerformanceReport(baseOptions({
    startDate: "2026-08-26",
    endDate: "2026-08-31",
    portfolios: [pms],
    snapshots: [{
      id: "pms-shown", portfolioId: "pms-1", asOfDate: "2026-07-31",
      createdAt: new Date("2026-08-26"), totalValue: 5_000_000,
    }],
    pmsCashFlows: [{ portfolioId: "pms-1", date: "2026-08-28", amount: 300_000, type: "INVESTMENT" }],
    authorizedOpeningBaseline: {
      date: "2026-08-25",
      snapshotThroughDate: "2026-08-31",
      carryUnchangedThroughDate: "2026-08-31",
    },
  }));
  const row = report.investments[0];
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 5_000_000);
  assert.equal(row.endValue, 5_000_000);
  assert.equal(row.invested, 0);
  assert.equal(row.withdrawn, 0);
  assert.equal(row.gain, 0);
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
  assert.ok(row.reasons.some((r) => r.includes("incomplete or inconsistent quantity evidence")));
});

test("older exact-identifier statements are repriced without a seven-day cutoff", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio],
    snapshots: [
      { id: "s1", portfolioId: "p1", asOfDate: "2025-10-31", createdAt: new Date("2025-11-01") },
      { id: "s2", portfolioId: "p1", asOfDate: "2026-03-31", createdAt: new Date("2026-04-01") },
    ],
    getHoldings: async (id) => id === "s1"
      ? [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 80000 })]
      : [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 110000 })],
    valueHolding: async (_portfolio, row, date) => ({
      marketValue: row.quantity * (date === OPENING ? 1_000 : 1_200),
      priceDate: date,
      source: "historical_stock_close",
    }),
  }));

  const row = report.investments.find((candidate) => candidate.name === "Acme Ltd")!;
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 100_000);
  assert.equal(row.endValue, 120_000);
});

test("carries an old statement quantity through fully evidenced exact trades", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio],
    snapshots: [
      { id: "s1", portfolioId: "p1", asOfDate: "2025-10-31", createdAt: new Date("2025-11-01") },
    ],
    getHoldings: async () =>
      [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 80000 })],
    tradeTransactions: [{
      portfolioId: "p1", action: "BUY", name: "Acme Ltd", isin: "INE000000001",
      assetType: "equity", quantity: 20, amount: 20000, currency: "INR",
      tradeDate: "2026-03-01", entityId: "e1",
    }],
    valueHolding: async (_portfolio, row, date) => ({
      marketValue: row.quantity * (date === OPENING ? 1_000 : 1_100),
      priceDate: date,
      source: "historical_stock_close",
    }),
  }));

  const row = report.investments.find((candidate) => candidate.name === "Acme Ltd")!;
  assert.equal(row.status, "ok");
  assert.equal(row.startValue, 100_000);
  assert.equal(row.endValue, 132_000);
  assert.equal(row.invested, 20_000);
  assert.equal(row.gain, 12_000);
});

test("does not carry quantity through an exact trade with a currency mismatch", async () => {
  const report = await buildPeriodPerformanceReport(baseOptions({
    portfolios: [equityPortfolio],
    snapshots: [
      { id: "s1", portfolioId: "p1", asOfDate: "2025-10-31", createdAt: new Date("2025-11-01") },
    ],
    getHoldings: async () =>
      [holding({ companyName: "Acme Ltd", isin: "INE000000001", quantity: 100, currentValue: 80000 })],
    tradeTransactions: [{
      portfolioId: "p1", action: "BUY", name: "Acme Ltd", isin: "INE000000001",
      assetType: "equity", quantity: 20, amount: 20000, currency: "USD",
      tradeDate: "2026-03-01", entityId: "e1",
    }],
    valueHolding: async (_portfolio, row, date) => ({
      marketValue: row.quantity * 1_000,
      priceDate: date,
      source: "historical_stock_close",
    }),
  }));

  const row = report.investments.find((candidate) => candidate.name === "Acme Ltd")!;
  assert.equal(row.status, "unavailable");
  assert.ok(row.reasons.some((reason) => reason.includes("incomplete or inconsistent quantity evidence")));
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

test("dashboard bridge requires exact PMS boundaries and excludes pre-period flows", async () => {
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
  }));

  const row = report.investments.find((candidate) => candidate.assetClass === "PMS")!;
  assert.equal(row.status, "unavailable");
  assert.ok(row.reasons.some((reason) => reason.includes(`not ${OPENING}`)));
  assert.deepEqual(row.flows, [{ date: "2026-03-01", amount: -100000 }]);
  assert.equal(row.invested, 100000);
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

test("unchanged Direct Equity carries its last explicit statement value without periodic filing", async () => {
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

  // Direct Stocks remains supported from its explicit baseline even when no
  // fresh checkpoint was filed, provided no contract note changed the row.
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
  assert.equal(staleRow.status, "ok");
  assert.equal(staleRow.startValue, 80000);
  assert.equal(staleRow.endValue, 80000);
  assert.equal(staleRow.gain, 0);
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

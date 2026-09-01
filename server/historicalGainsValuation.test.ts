import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildBoundaryValuation,
  expectedMarketDateOnOrBefore,
  historicalHoldingValue,
  historicalObservationNeedsRefresh,
  historicalQuotePrice,
  isAcceptableQuoteCurrency,
  pickIsinSearchSymbols,
  type GainsHolding,
  type GainsPortfolio,
  type GainsSnapshot,
  type HistoricalHoldingValue,
} from "./historical-gains-valuation";

const portfolio: GainsPortfolio = {
  id: "portfolio-1",
  name: "Direct Stocks",
  type: "DIRECT_EQUITY",
  currency: "INR",
  entityId: "entity-1",
  market: "India",
};

const snapshot = (asOfDate: string): GainsSnapshot => ({
  id: `snapshot-${asOfDate}`,
  portfolioId: portfolio.id,
  asOfDate,
  createdAt: `${asOfDate}T12:00:00Z`,
});

const holding = (overrides: Partial<GainsHolding> = {}): GainsHolding => ({
  companyName: "Example Ltd",
  ticker: "EXAMPLE",
  currency: "INR",
  entityId: "entity-1",
  quantity: 10,
  purchaseValue: 800,
  currentValue: 1_000,
  ...overrides,
});

const allEntities = {
  entityIds: null,
  includeUnassigned: false,
};

test("historical stored observations refresh toward the selected market date", () => {
  assert.equal(expectedMarketDateOnOrBefore("2026-08-26"), "2026-08-26");
  assert.equal(expectedMarketDateOnOrBefore("2026-08-30"), "2026-08-28");
  assert.equal(historicalObservationNeedsRefresh("2026-08-21", "2026-08-26"), true);
  assert.equal(historicalObservationNeedsRefresh("2026-08-26", "2026-08-26"), false);
  assert.equal(historicalObservationNeedsRefresh("2026-08-28", "2026-08-30"), false);
});

test("uses statement value when the snapshot exactly matches the requested date", async () => {
  let historicalCalls = 0;
  const result = await buildBoundaryValuation({
    requestedDate: "2026-03-31",
    portfolios: [portfolio],
    snapshots: [snapshot("2026-03-31")],
    getHoldings: async () => [holding()],
    scope: allEntities,
    valueHolding: async () => {
      historicalCalls += 1;
      return null;
    },
  });

  assert.equal(historicalCalls, 0);
  assert.equal(result.complete, true);
  assert.equal(result.totals.INR.gain, 200);
  assert.equal(result.totals.INR.statementPricedCount, 1);
  assert.equal(result.sources[0].snapshotDate, "2026-03-31");
});

test("revalues an older position snapshot at the requested boundary", async () => {
  const historical: HistoricalHoldingValue = {
    marketValue: 1_250,
    priceDate: "2026-03-30",
    source: "historical_stock_close",
  };
  const result = await buildBoundaryValuation({
    requestedDate: "2026-03-31",
    portfolios: [portfolio],
    snapshots: [snapshot("2026-03-26")],
    getHoldings: async () => [holding()],
    scope: allEntities,
    valueHolding: async () => historical,
  });

  assert.equal(result.totals.INR.gain, 450);
  assert.equal(result.totals.INR.historicalPricedCount, 1);
  assert.equal(result.sources[0].priceDateFrom, "2026-03-30");
});

test("an exact-identifier position older than seven days is repriced at the boundary", async () => {
  const result = await buildBoundaryValuation({
    requestedDate: "2026-03-31",
    portfolios: [portfolio],
    snapshots: [snapshot("2026-03-20")],
    getHoldings: async () => [holding()],
    scope: allEntities,
    valueHolding: async () => ({
      marketValue: 1_250,
      priceDate: "2026-03-30",
      source: "historical_stock_close",
    }),
  });

  assert.equal(result.complete, true);
  assert.equal(result.totals.INR.gain, 450);
  assert.equal(result.sources[0].status, "complete");
});

test("a scoped trade after a snapshot makes that boundary unavailable", async () => {
  const result = await buildBoundaryValuation({
    requestedDate: "2026-03-31",
    portfolios: [portfolio],
    snapshots: [snapshot("2026-03-28")],
    getHoldings: async () => [holding()],
    scope: allEntities,
    positionTransactions: [
      {
        portfolioId: portfolio.id,
        tradeDate: "2026-03-29",
        action: "BUY",
      },
      {
        portfolioId: portfolio.id,
        tradeDate: "2026-03-30",
        action: "SELL",
      },
    ],
    valueHolding: async () => ({
      marketValue: 1_250,
      priceDate: "2026-03-30",
      source: "historical_stock_close",
    }),
  });

  assert.equal(result.complete, false);
  assert.equal(result.totals.INR.gain, null);
  assert.equal(result.sources[0].status, "position_changed");
  assert.match(result.warnings[0], /lacks a unique exact holding identifier/);
});

test("safely reconciles an exact holding's intervening trade quantity", async () => {
  const result = await buildBoundaryValuation({
    requestedDate: "2026-03-31",
    portfolios: [portfolio],
    snapshots: [snapshot("2026-01-31")],
    getHoldings: async () => [holding({ quantity: 10, purchaseValue: 800 })],
    scope: allEntities,
    positionTransactions: [{
      portfolioId: portfolio.id,
      tradeDate: "2026-03-01",
      action: "BUY",
      ticker: "EXAMPLE",
      name: "Example Ltd",
      quantity: 5,
      amount: 500,
      currency: "INR",
      entityId: "entity-1",
    }],
    valueHolding: async (_portfolio, row) => ({
      marketValue: row.quantity * 120,
      priceDate: "2026-03-31",
      source: "historical_stock_close",
    }),
  });

  assert.equal(result.complete, true);
  assert.equal(result.totals.INR.value, 1_800);
  assert.equal(result.totals.INR.cost, 1_300);
});

test("an appended inverse BUY reversal restores a safely reconciled sale", async () => {
  const result = await buildBoundaryValuation({
    requestedDate: "2026-03-31",
    portfolios: [portfolio],
    snapshots: [snapshot("2026-01-31")],
    getHoldings: async () => [holding({ quantity: 10, purchaseValue: 800 })],
    scope: allEntities,
    positionTransactions: [
      {
        id: "sale-1", portfolioId: portfolio.id, tradeDate: "2026-03-01",
        action: "SELL", ticker: "EXAMPLE", name: "Example Ltd", quantity: 10,
        amount: 1_200, currency: "INR", entityId: "entity-1",
      },
      {
        id: "undo-sale-1", portfolioId: portfolio.id, tradeDate: "2026-03-02",
        action: "BUY", ticker: "EXAMPLE", name: "Example Ltd", quantity: 10,
        amount: -1_200, currency: "INR", entityId: "entity-1",
        reversalOfTransactionId: "sale-1",
      },
    ],
    valueHolding: async (_portfolio, row) => ({
      marketValue: row.quantity * 100,
      priceDate: "2026-03-31",
      source: "historical_stock_close",
    }),
  });

  assert.equal(result.complete, true);
  assert.equal(result.totals.INR.value, 1_000);
  assert.equal(result.totals.INR.cost, 800);
});

test("a malformed appended reversal remains unavailable", async () => {
  const result = await buildBoundaryValuation({
    requestedDate: "2026-03-31",
    portfolios: [portfolio],
    snapshots: [snapshot("2026-01-31")],
    getHoldings: async () => [holding()],
    scope: allEntities,
    positionTransactions: [
      {
        id: "sale-1", portfolioId: portfolio.id, tradeDate: "2026-03-01",
        action: "SELL", ticker: "EXAMPLE", name: "Example Ltd", quantity: 5,
        amount: 600, currency: "INR", entityId: "entity-1",
      },
      {
        portfolioId: portfolio.id, tradeDate: "2026-03-02",
        action: "BUY", ticker: "EXAMPLE", name: "Example Ltd", quantity: 5,
        // Reversal amounts are appended with the opposite (negative) sign.
        amount: 600, currency: "INR", entityId: "entity-1",
        reversalOfTransactionId: "sale-1",
      },
    ],
  });

  assert.equal(result.complete, false);
  assert.equal(result.sources[0].status, "position_changed");
  assert.match(result.warnings[0], /purchase cost evidence is incomplete/);
});

test("keeps an old position unavailable when intervening quantity evidence is incomplete", async () => {
  const result = await buildBoundaryValuation({
    requestedDate: "2026-03-31",
    portfolios: [portfolio],
    snapshots: [snapshot("2026-01-31")],
    getHoldings: async () => [holding()],
    scope: allEntities,
    positionTransactions: [{
      portfolioId: portfolio.id,
      tradeDate: "2026-03-01",
      action: "BUY",
      ticker: "EXAMPLE",
      name: "Example Ltd",
      quantity: null,
      amount: 500,
      currency: "INR",
      entityId: "entity-1",
    }],
  });

  assert.equal(result.complete, false);
  assert.equal(result.totals.INR.value, null);
  assert.equal(result.sources[0].status, "position_changed");
  assert.match(result.warnings[0], /incomplete entity, currency, or quantity evidence/);
});

test("partial pricing remains explicitly unavailable while exposing partial evidence", async () => {
  const result = await buildBoundaryValuation({
    requestedDate: "2026-03-31",
    portfolios: [portfolio],
    snapshots: [snapshot("2026-03-26")],
    getHoldings: async () => [
      holding(),
      holding({ companyName: "Unmapped Ltd", ticker: null, purchaseValue: 500 }),
    ],
    scope: allEntities,
    valueHolding: async (_portfolio, row) =>
      row.ticker
        ? { marketValue: 1_250, priceDate: "2026-03-30", source: "historical_stock_close" }
        : null,
  });

  assert.equal(result.complete, false);
  assert.equal(result.totals.INR.gain, null);
  assert.equal(result.totals.INR.partialGain, 450);
  assert.equal(result.totals.INR.pricedCount, 1);
  assert.equal(result.totals.INR.unpricedCount, 1);
  assert.match(result.warnings[0], /could not be valued/);
});

test("entity scope excludes other owners without treating them as missing", async () => {
  const result = await buildBoundaryValuation({
    requestedDate: "2026-03-31",
    portfolios: [portfolio],
    snapshots: [snapshot("2026-03-31")],
    getHoldings: async () => [
      holding({ entityId: "entity-1" }),
      holding({ entityId: "entity-2", companyName: "Other Owner Ltd" }),
    ],
    scope: {
      entityIds: new Set(["entity-1"]),
      includeUnassigned: false,
    },
  });

  assert.equal(result.complete, true);
  assert.equal(result.totals.INR.holdingCount, 1);
  assert.equal(result.totals.INR.gain, 200);
});

test("missing boundary snapshot is unavailable rather than copied from a later statement", async () => {
  const result = await buildBoundaryValuation({
    requestedDate: "2026-03-31",
    portfolios: [portfolio],
    snapshots: [snapshot("2026-04-01")],
    getHoldings: async () => [holding()],
    scope: allEntities,
  });

  assert.equal(result.complete, false);
  assert.equal(result.totals.INR.gain, null);
  assert.equal(result.sources[0].status, "missing_snapshot");
  assert.match(result.warnings[0], /No dated holding snapshot/);
});

test("an exact empty snapshot is an authoritative zero after a full exit", async () => {
  const result = await buildBoundaryValuation({
    requestedDate: "2026-03-31",
    portfolios: [portfolio],
    snapshots: [snapshot("2026-03-31")],
    getHoldings: async () => [],
    scope: allEntities,
  });

  assert.equal(result.complete, true);
  assert.equal(result.totals.INR.gain, 0);
  assert.equal(result.totals.INR.cost, 0);
  assert.equal(result.totals.INR.value, 0);
  assert.equal(result.sources[0].status, "empty_snapshot");
});

test("a stock with neither ticker nor ISIN is unavailable instead of name-matched", async () => {
  // Identifier-only matching: an ISIN may be resolved to a listing, but a
  // bare company name must never be fuzzy-matched to a symbol.
  const result = await historicalHoldingValue(
    portfolio,
    holding({ ticker: null, isin: null }),
    "2026-03-31",
  );

  assert.equal(result, null);
});

test("a mutual fund without a stored scheme code or ISIN is unavailable instead of name-matched", async () => {
  const result = await historicalHoldingValue(
    { ...portfolio, type: "MUTUAL_FUND" },
    holding({ ticker: null, isin: null, rawRowJson: null }),
    "2026-03-31",
  );

  assert.equal(result, null);
});
test("pickIsinSearchSymbols prefers NSE, then BSE, then other listings", () => {
  const symbols = pickIsinSearchSymbols([
    { symbol: "wipro.bo" },
    { symbol: "WIT" },            // NYSE ADR
    { symbol: "WIPRO.NS" },
    { symbol: "WIPRO.NS" },       // duplicate collapses
    { symbol: null },              // malformed entries are ignored
    {},
  ]);
  assert.deepEqual(symbols, ["WIPRO.NS", "WIPRO.BO", "WIT"]);
});

test("pickIsinSearchSymbols caps candidates and tolerates empty input", () => {
  assert.deepEqual(pickIsinSearchSymbols([]), []);
  assert.deepEqual(pickIsinSearchSymbols(undefined as any), []);
  const many = pickIsinSearchSymbols([
    { symbol: "A.NS" }, { symbol: "B.NS" }, { symbol: "C.BO" }, { symbol: "D" }, { symbol: "E" },
  ]);
  assert.equal(many.length, 3);
  assert.deepEqual(many, ["A.NS", "B.NS", "C.BO"]);
});

test("pickIsinSearchSymbols accepts only NSE/BSE listings for Indian ISINs", () => {
  const quotes = [{ symbol: "WIT" }, { symbol: "WIPRO.BO" }, { symbol: "WIPRO.NS" }];
  // Indian ISIN: a fuzzy foreign-exchange hit must never be a candidate.
  assert.deepEqual(pickIsinSearchSymbols(quotes, "INE075A01022"), ["WIPRO.NS", "WIPRO.BO"]);
  // Non-Indian ISIN keeps other listings as a fallback.
  assert.deepEqual(pickIsinSearchSymbols(quotes, "US97651M1099"), ["WIPRO.NS", "WIPRO.BO", "WIT"]);
});

test("isAcceptableQuoteCurrency rejects minor units and cross-currency listings", () => {
  assert.equal(isAcceptableQuoteCurrency("INR", "INR"), true);
  assert.equal(isAcceptableQuoteCurrency("USD", "usd"), true);
  assert.equal(isAcceptableQuoteCurrency(undefined, "INR"), true); // no meta reported
  assert.equal(isAcceptableQuoteCurrency("", "INR"), true);
  assert.equal(isAcceptableQuoteCurrency("GBp", "GBP"), false); // pence ≠ pounds (100x)
  assert.equal(isAcceptableQuoteCurrency("ZAc", "ZAR"), false);
  assert.equal(isAcceptableQuoteCurrency("USD", "INR"), false);
});

test("missing and zero historical closes are not converted into zero-valued holdings", () => {
  assert.equal(historicalQuotePrice(null), null);
  assert.equal(historicalQuotePrice(undefined), null);
  assert.equal(historicalQuotePrice(""), null);
  assert.equal(historicalQuotePrice(0), null);
  assert.equal(historicalQuotePrice("0"), null);
  assert.equal(historicalQuotePrice(-1), null);
  assert.equal(historicalQuotePrice("not-a-price"), null);
  assert.equal(historicalQuotePrice(447.25), 447.25);
  assert.equal(historicalQuotePrice("447.25"), 447.25);
});

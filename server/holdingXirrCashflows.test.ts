import assert from "node:assert/strict";
import test from "node:test";
import { buildHoldingLedgerCashFlows } from "./holding-xirr-cashflows";

const holding = {
  id: "holding-1",
  companyName: "Alpha Limited",
  ticker: "ALPHA",
  isin: "INE001A01036",
  entityId: "entity-1",
  quantity: 60,
};

test("ledger cash flows require quantity coverage through the current holding", () => {
  const flows = buildHoldingLedgerCashFlows({
    holding,
    portfolioId: "portfolio-1",
    allowIdentityMatch: true,
    transactions: [
      { portfolioId: "portfolio-1", entityId: "entity-1", isin: "INE001A01036", action: "BUY", quantity: 100, amount: 1000, tradeDate: "2024-01-01" },
      { portfolioId: "portfolio-1", entityId: "entity-1", isin: "INE001A01036", action: "SELL", quantity: 40, amount: 600, tradeDate: "2025-01-01" },
    ],
  });
  assert.deepEqual(flows?.map((flow) => flow.amount), [-1000, 600]);
});

test("dividend payouts are positive XIRR cash flows without changing unit coverage", () => {
  const flows = buildHoldingLedgerCashFlows({
    holding,
    portfolioId: "portfolio-1",
    allowIdentityMatch: true,
    transactions: [
      { portfolioId: "portfolio-1", entityId: "entity-1", isin: holding.isin, action: "BUY", quantity: 60, amount: 600, tradeDate: "2024-01-01" },
      { portfolioId: "portfolio-1", entityId: "entity-1", isin: holding.isin, action: "DIVIDEND", quantity: 0, amount: 75, tradeDate: "2024-07-01" },
    ],
  });
  assert.deepEqual(flows?.map(flow => flow.amount), [-600, 75]);
});

test("invalid dividend payouts make reconstructed XIRR unavailable", () => {
  const flows = buildHoldingLedgerCashFlows({
    holding,
    portfolioId: "portfolio-1",
    allowIdentityMatch: true,
    transactions: [
      { portfolioId: "portfolio-1", entityId: "entity-1", isin: holding.isin, action: "BUY", quantity: 60, amount: 600, tradeDate: "2024-01-01" },
      { portfolioId: "portfolio-1", entityId: "entity-1", isin: holding.isin, action: "DIVIDEND", quantity: 0, amount: 0, tradeDate: "2024-07-01" },
    ],
  });
  assert.equal(flows, null);
});

test("incomplete ledger coverage is rejected instead of manufacturing XIRR", () => {
  const flows = buildHoldingLedgerCashFlows({
    holding,
    portfolioId: "portfolio-1",
    allowIdentityMatch: true,
    transactions: [
      { portfolioId: "portfolio-1", entityId: "entity-1", isin: "INE001A01036", action: "BUY", quantity: 50, amount: 500, tradeDate: "2024-01-01" },
    ],
  });
  assert.equal(flows, null);
});

test("exact holding links remain usable when identity matching is ambiguous", () => {
  const flows = buildHoldingLedgerCashFlows({
    holding,
    portfolioId: "portfolio-1",
    allowIdentityMatch: false,
    transactions: [
      { appliedHoldingId: "holding-1", portfolioId: "portfolio-1", entityId: "entity-1", action: "BUY", quantity: 60, amount: 600, tradeDate: "2024-01-01" },
      { portfolioId: "portfolio-1", entityId: "entity-1", isin: "INE001A01036", action: "BUY", quantity: 60, amount: 900, tradeDate: "2024-02-01" },
    ],
  });
  assert.deepEqual(flows?.map((flow) => flow.amount), [-600]);
});

test("correction lineage uses only the active replacement cash flow", () => {
  const flows = buildHoldingLedgerCashFlows({
    holding,
    portfolioId: "portfolio-1",
    allowIdentityMatch: true,
    transactions: [
      { id: "original", portfolioId: "portfolio-1", entityId: "entity-1", isin: holding.isin, action: "BUY", quantity: 100, amount: 1000, tradeDate: "2024-01-01", sourceFileHash: "file", brokerTradeId: "fill" },
      { id: "reversal", portfolioId: "portfolio-1", entityId: "entity-1", isin: holding.isin, action: "SELL", quantity: 100, amount: -1000, tradeDate: "2024-01-01", reversalOfTransactionId: "original", sourceFileHash: "file", brokerTradeId: "fill" },
      { id: "replacement", portfolioId: "portfolio-1", entityId: "entity-1", isin: holding.isin, action: "BUY", quantity: 60, amount: 900, tradeDate: "2024-01-02", correctionOfTransactionId: "original", sourceFileHash: "file", brokerTradeId: "fill" },
    ],
  });
  assert.deepEqual(flows?.map((flow) => flow.amount), [-900]);
});

test("invalid calendar dates and cross-portfolio exact links are rejected", () => {
  const invalidDate = buildHoldingLedgerCashFlows({
    holding,
    portfolioId: "portfolio-1",
    allowIdentityMatch: true,
    transactions: [
      { portfolioId: "portfolio-1", entityId: "entity-1", isin: holding.isin, action: "BUY", quantity: 60, amount: 600, tradeDate: "2025-02-30" },
    ],
  });
  assert.equal(invalidDate, null);

  const crossPortfolio = buildHoldingLedgerCashFlows({
    holding,
    portfolioId: "portfolio-1",
    allowIdentityMatch: false,
    transactions: [
      { appliedHoldingId: "holding-1", portfolioId: "portfolio-2", entityId: "entity-1", action: "BUY", quantity: 60, amount: 600, tradeDate: "2024-01-01" },
    ],
  });
  assert.equal(crossPortfolio, null);
});
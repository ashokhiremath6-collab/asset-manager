import assert from "node:assert/strict";
import test from "node:test";
import {
  buildHoldingLedgerCashFlows,
  deriveHoldingLedgerPurchaseDate,
  selectCurrentLedgerVersions,
} from "./holding-xirr-cashflows";
import { computeLiveHoldingMetrics } from "./live-holding-metrics";
import { calculateBracketedXIRR } from "@shared/xirr";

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

test("purchase date is the earliest active purchase even when transactions are unordered", () => {
  const options = {
    holding,
    portfolioId: "portfolio-1",
    allowIdentityMatch: true,
    transactions: [
      { id: "later", portfolioId: "portfolio-1", entityId: "entity-1", isin: holding.isin, action: "BUY", quantity: 20, amount: 300, tradeDate: "2024-06-01" },
      { id: "earliest", portfolioId: "portfolio-1", entityId: "entity-1", isin: holding.isin, action: "BUY", quantity: 40, amount: 400, tradeDate: "2023-02-15" },
    ],
  };
  assert.equal(deriveHoldingLedgerPurchaseDate(options), "2023-02-15");
});

test("purchase date ignores reversed purchases and uses their active correction", () => {
  const options = {
    holding,
    portfolioId: "portfolio-1",
    allowIdentityMatch: true,
    transactions: [
      { id: "original", portfolioId: "portfolio-1", entityId: "entity-1", isin: holding.isin, action: "BUY", quantity: 60, amount: 600, tradeDate: "2022-01-01" },
      { id: "reversal", portfolioId: "portfolio-1", entityId: "entity-1", isin: holding.isin, action: "SELL", quantity: 60, amount: 600, tradeDate: "2022-01-01", reversalOfTransactionId: "original" },
      { id: "replacement", portfolioId: "portfolio-1", entityId: "entity-1", isin: holding.isin, action: "BUY", quantity: 60, amount: 650, tradeDate: "2022-01-05", correctionOfTransactionId: "original" },
    ],
  };
  assert.equal(deriveHoldingLedgerPurchaseDate(options), "2022-01-05");
});

test("production-shaped Meta and AMD histories produce purchase dates and native-currency XIRR", () => {
  const cases = [
    {
      holding: { id: "meta", companyName: "Meta Platforms Inc", entityId: "entity-1", quantity: 296 },
      expectedDate: "2020-08-10",
      livePrice: 592,
      transactions: [
        ["BUY", 70, 19_217.1, "2020-08-10"],
        ["BUY", 240, 29_068.8, "2021-03-31"],
        ["BUY", 150, 44_868, "2021-05-21"],
        ["DIVIDEND", 0, 161, "2024-03-26"],
        ["SELL", 50, 31_802, "2025-11-04"],
        ["SELL", 19, 11_988.24, "2025-11-05"],
        ["SELL", 200, 126_010, "2025-11-10"],
        ["BUY", 60, 36_844.8, "2026-05-18"],
        ["BUY", 45, 27_633.6, "2026-06-03"],
      ],
    },
    {
      holding: { id: "amd", companyName: "Advanced Micro Devices Inc", entityId: "entity-1", quantity: 317 },
      expectedDate: "2024-09-16",
      livePrice: 230,
      transactions: [
        ["BUY", 304, 45_973.92, "2024-09-16"],
        ["SELL", 310, 48_539.8, "2024-09-23"],
        ["BUY", 383, 59_970.14, "2024-09-23"],
        ["SELL", 60, 15_516.6, "2025-11-05"],
      ],
    },
  ] as const;

  for (const item of cases) {
    const options = {
      holding: item.holding,
      portfolioId: "lrs-portfolio",
      allowIdentityMatch: false,
      transactions: item.transactions.map(([action, quantity, amount, tradeDate], index) => ({
        id: `${item.holding.id}-${index}`,
        appliedHoldingId: item.holding.id,
        portfolioId: "lrs-portfolio",
        entityId: "entity-1",
        action,
        quantity,
        amount,
        tradeDate,
        entryMode: "HISTORY_ONLY",
      })),
    };
    const cashFlows = buildHoldingLedgerCashFlows(options);
    assert.ok(cashFlows, item.holding.companyName);
    assert.equal(deriveHoldingLedgerPurchaseDate(options), item.expectedDate);
    const metrics = computeLiveHoldingMetrics({
      quantity: item.holding.quantity,
      livePrice: item.livePrice,
      purchaseValue: null,
      cashFlows,
      terminalDate: "2026-09-07",
    });
    assert.ok(metrics.irr != null && Number.isFinite(metrics.irr), item.holding.companyName);
  }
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

test("the user-edited correction is the only current ledger version", () => {
  const rows = selectCurrentLedgerVersions([
    {
      id: "original", reversalOfTransactionId: null,
      correctionOfTransactionId: null, amount: 100,
    },
    {
      id: "edited", reversalOfTransactionId: null,
      correctionOfTransactionId: "original", amount: 125,
    },
  ]);

  assert.deepEqual(rows.map((row) => row.id), ["edited"]);
  assert.equal(rows[0].amount, 125);
});

test("linked DBS security and cash legs contribute units once and economic cash once", () => {
  const flows = buildHoldingLedgerCashFlows({
    holding: { id: "holding-1", companyName: "Example Fund", entityId: "entity-1", quantity: 2 },
    portfolioId: "portfolio-1",
    allowIdentityMatch: true,
    transactions: [
      {
        id: "security-leg", portfolioId: "portfolio-1", entityId: "entity-1",
        appliedHoldingId: "holding-1", name: "Example Fund", action: "SUBSCRIPTION",
        quantity: 2, price: 20, amount: 40, signedCashAmount: -40,
        currency: "USD", linkedEventId: "event-1", legKind: "SECURITY",
        tradeDate: "2025-01-01", parserVersion: "dbs-lrs-v1",
      },
      {
        id: "cash-leg", portfolioId: "portfolio-1", entityId: "entity-1",
        appliedHoldingId: "holding-1", name: "Example Fund", action: "SUBSCRIPTION",
        quantity: 2, amount: 41, signedCashAmount: -41,
        currency: "USD", linkedEventId: "event-1", legKind: "CASH",
        tradeDate: "2025-01-03", valueDate: "2025-01-05",
      },
    ],
  });
  assert.ok(flows);
  assert.equal(flows.length, 1);
  assert.equal(flows[0].amount, -41);
  assert.equal(flows[0].date.toISOString().slice(0, 10), "2025-01-05");
});

test("unlinked zero-unit DBS cash evidence supplies proceeds without changing units", () => {
  const flows = buildHoldingLedgerCashFlows({
    holding: { id: "holding-1", companyName: "CrowdStrike Holding INC", entityId: "entity-1", quantity: 10 },
    portfolioId: "portfolio-1",
    allowIdentityMatch: false,
    transactions: [
      {
        id: "subscription", appliedHoldingId: "holding-1", portfolioId: "portfolio-1",
        entityId: "entity-1", action: "SUBSCRIPTION", quantity: 205,
        amount: 24_114.15, currency: "USD", tradeDate: "2023-02-22",
        valueDate: "2026-08-06", legKind: "SECURITY", linkedEventId: "event-1",
      },
      {
        id: "first-sale", appliedHoldingId: "holding-1", portfolioId: "portfolio-1",
        entityId: "entity-1", action: "SELL", quantity: 100,
        amount: 54_723, currency: "USD", tradeDate: "2025-11-10",
      },
      {
        id: "split", appliedHoldingId: "holding-1", portfolioId: "portfolio-1",
        entityId: "entity-1", action: "SPLIT", quantity: 315,
        amount: 0, currency: "USD", tradeDate: "2026-07-02",
      },
      {
        id: "security-sale", appliedHoldingId: "holding-1", portfolioId: "portfolio-1",
        entityId: "entity-1", action: "SELL", quantity: 410,
        amount: 88_150, currency: "USD", tradeDate: "2026-08-05",
      },
      {
        id: "cash-evidence", appliedHoldingId: "holding-1", portfolioId: "portfolio-1",
        entityId: "entity-1", action: "SELL", quantity: 0,
        amount: 8_357_995.5, signedCashAmount: 88_015.96,
        currency: "USD", tradeDate: "2026-08-06",
      },
    ],
  });

  assert.deepEqual(flows?.map((flow) => flow.amount), [-24_114.15, 54_723, 88_015.96]);
  assert.equal(flows?.[0].date.toISOString().slice(0, 10), "2023-02-22");
  const metrics = computeLiveHoldingMetrics({
    quantity: 10,
    livePrice: 231,
    purchaseValue: null,
    cashFlows: flows!,
    terminalDate: "2026-08-31",
  });
  assert.ok(metrics?.irr != null);
  assert.ok(Math.abs(metrics.irr - 77.0732975641111) < 1e-8);
  const fallbackRate = calculateBracketedXIRR([
    ...flows!,
    { date: new Date("2026-08-31T00:00:00.000Z"), amount: 2_310 },
  ]);
  assert.ok(fallbackRate != null);
  assert.ok(Math.abs(fallbackRate * 100 - 77.0732975641111) < 1e-8);
});

test("native-currency purchase wins over a duplicate mislabeled branch and corrected distributions dedupe", () => {
  const flows = buildHoldingLedgerCashFlows({
    holding: {
      id: "holding-1", companyName: "ASML Holding NV",
      entityId: "entity-1", quantity: 60, currency: "USD",
    },
    portfolioId: "portfolio-1",
    allowIdentityMatch: false,
    transactions: [
      {
        id: "inr-branch", appliedHoldingId: "holding-1", portfolioId: "portfolio-1",
        entityId: "entity-1", action: "BUY", quantity: 60, price: 815.6215,
        amount: 48_937.29, currency: "INR", tradeDate: "2024-09-25",
        correctionOfTransactionId: "old-inr",
      },
      {
        id: "usd-branch", appliedHoldingId: "holding-1", portfolioId: "portfolio-1",
        entityId: "entity-1", action: "BUY", quantity: 60, price: 815.62,
        amount: 48_937.2, currency: "USD", tradeDate: "2024-09-25",
        correctionOfTransactionId: "old-usd",
      },
      {
        id: "dividend-a", appliedHoldingId: "holding-1", portfolioId: "portfolio-1",
        entityId: "entity-1", action: "DIVIDEND", quantity: 0,
        amount: 161.59, currency: "USD", tradeDate: "2026-05-05",
        correctionOfTransactionId: "old-dividend-a",
      },
      {
        id: "dividend-b", appliedHoldingId: "holding-1", portfolioId: "portfolio-1",
        entityId: "entity-1", action: "DIVIDEND", quantity: 0,
        amount: 161.59, currency: "USD", tradeDate: "2026-05-05",
        correctionOfTransactionId: "old-dividend-b",
      },
    ],
  });

  assert.deepEqual(flows?.map((flow) => flow.amount), [-48_937.2, 161.59]);
});

test("a manually corrected row does not inherit stale DBS cash-leg evidence", () => {
  const flows = buildHoldingLedgerCashFlows({
    holding: { ...holding, quantity: 60 },
    portfolioId: "portfolio-1",
    allowIdentityMatch: false,
    transactions: [
      {
        id: "corrected", appliedHoldingId: "holding-1", portfolioId: "portfolio-1",
        entityId: "entity-1", action: "BUY", quantity: 60, amount: 600,
        tradeDate: "2020-01-01", linkedEventId: "old-event", legKind: "SECURITY",
        currency: "INR", correctionOfTransactionId: "original",
      },
      {
        id: "original", appliedHoldingId: "holding-1", portfolioId: "portfolio-1",
        entityId: "entity-1", action: "SELL", quantity: 60, amount: 900,
        signedCashAmount: 9, tradeDate: "2026-01-01", linkedEventId: "old-event",
        legKind: "SECURITY", parserVersion: "dbs-lrs-v1", currency: "USD",
      },
      {
        id: "cash", appliedHoldingId: "holding-1", portfolioId: "portfolio-1",
        entityId: "entity-1", action: "SELL", quantity: 0, amount: 900,
        signedCashAmount: 9, tradeDate: "2026-01-02", linkedEventId: "old-event",
        legKind: "CASH", parserVersion: "dbs-lrs-v1", currency: "USD",
      },
    ],
  });
  assert.equal(flows?.length, 1);
  assert.equal(flows?.[0].amount, -600);
  assert.equal(flows?.[0].date.toISOString().slice(0, 10), "2020-01-01");
});

test("DBS split adjustments change quantity coverage without requiring cash", () => {
  const flows = buildHoldingLedgerCashFlows({
    holding: { ...holding, quantity: 20 },
    portfolioId: "portfolio-1",
    allowIdentityMatch: true,
    transactions: [
      {
        portfolioId: "portfolio-1", entityId: "entity-1", isin: holding.isin,
        action: "BUY", quantity: 10, amount: 100, tradeDate: "2024-01-01",
      },
      {
        portfolioId: "portfolio-1", entityId: "entity-1", isin: holding.isin,
        action: "SPLIT", quantity: 10, amount: 0, signedCashAmount: 0,
        tradeDate: "2025-01-01", parserVersion: "dbs-lrs-v1", legKind: "SECURITY",
      },
    ],
  });
  assert.deepEqual(flows?.map(flow => flow.amount), [-100]);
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
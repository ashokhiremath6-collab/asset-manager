import assert from "node:assert/strict";
import test from "node:test";
import type { EffectiveLrsRecordHistoryTransaction } from "./lrs-record-history";
import { calculateLrsAggregateXirr } from "./lrs-aggregate-xirr";

const trade = (
  id: string,
  action: "BUY" | "SELL",
  tradeDate: string,
  quantity: number,
  price: number,
  currency = "USD",
): EffectiveLrsRecordHistoryTransaction => ({
  id, version: 1, metadataVersion: 1, action, tradeDate, quantity, price,
  fees: 0, amount: quantity * price, grossAmount: null, taxWithheld: null,
  netAmount: null, currency, notes: null, source: "manual",
});

const active = {
  holdingId: "active",
  entityId: "owner",
  advisorId: null,
  investmentType: "ORDINARY SHARES",
  isActive: true,
  transactions: [trade("buy", "BUY", "2024-01-01", 10, 10)],
  terminal: {
    quantity: 10, valuationQuantity: 10, currentValue: 120,
    valuationDate: "2025-01-01", currency: "USD",
  },
};

test("aggregate LRS XIRR converts every flow with its own dated FX rate", async () => {
  const requested: string[] = [];
  const result = await calculateLrsAggregateXirr([active], async (currency, date) => {
    requested.push(`${currency}:${date}`);
    return {
      status: "available", currency, requestedDate: date, date,
      rateToInr: date === "2024-01-01" ? 80 : 90, source: "fixture",
    };
  });
  assert.equal(result.status, "calculated");
  assert.deepEqual(requested.sort(), ["USD:2024-01-01", "USD:2025-01-01"]);
  // INR flows are -8,000 and +10,800, not both converted at current FX.
  assert.ok(result.value! > 34 && result.value! < 36);
});

test("aggregate LRS XIRR includes fully exited history without a terminal value", async () => {
  const exited = {
    ...active,
    holdingId: "exited",
    isActive: false,
    transactions: [
      trade("buy-exited", "BUY", "2023-01-01", 5, 10),
      trade("sell-exited", "SELL", "2024-01-01", 5, 12),
    ],
    terminal: { ...active.terminal, quantity: 5, currentValue: 999, valuationDate: "2025-01-01" },
  };
  const dates: string[] = [];
  const result = await calculateLrsAggregateXirr([exited], async (currency, date) => {
    dates.push(date);
    return { status: "available", currency, requestedDate: date, date, rateToInr: 1, source: "fixture" };
  });
  assert.equal(result.status, "calculated");
  assert.equal(result.includedFlowCount, 2);
  assert.deepEqual(dates.sort(), ["2023-01-01", "2024-01-01"]);
  assert.ok(Math.abs(result.value! - 20) < 0.01);
});

test("imported ledger aggregation includes one terminal value for an open position", async () => {
  const requested: string[] = [];
  const result = await calculateLrsAggregateXirr([{
    ...active,
    transactions: [],
    ledgerCashFlows: [{ date: "2024-01-01", amount: -100, currency: "USD" }],
    ledgerProjectedQuantity: 10,
    ledgerPurchasedQuantity: 10,
    ledgerSoldQuantity: 0,
  }], async (currency, date) => {
    requested.push(`${currency}:${date}`);
    return {
      status: "available", currency, requestedDate: date, date,
      rateToInr: 1, source: "fixture",
    };
  });
  assert.equal(result.status, "calculated");
  assert.equal(result.includedFlowCount, 2);
  assert.deepEqual(requested.sort(), ["USD:2024-01-01", "USD:2025-01-01"]);
  assert.ok(result.value! > 19 && result.value! < 21);
});

test("corrected current quantity reconciles to the ledger while scaling an older valuation basis", async () => {
  const result = await calculateLrsAggregateXirr([{
    ...active,
    transactions: [],
    ledgerCashFlows: [{ date: "2024-01-01", amount: -2960, currency: "USD" }],
    ledgerProjectedQuantity: 331,
    ledgerPurchasedQuantity: 331,
    ledgerSoldQuantity: 0,
    terminal: {
      ...active.terminal,
      quantity: 331,
      valuationQuantity: 296,
      currentValue: 2960,
    },
  }], async (currency, date) => ({
    status: "available", currency, requestedDate: date, date,
    rateToInr: 1, source: "fixture",
  }));
  assert.equal(result.status, "calculated");
  assert.equal(result.includedFlowCount, 2);
  assert.ok(result.value! > 11.7 && result.value! < 12);
});

test("imported ledger aggregation omits terminal value for a fully exited position", async () => {
  const requested: string[] = [];
  const result = await calculateLrsAggregateXirr([{
    ...active,
    transactions: [],
    ledgerCashFlows: [
      { date: "2023-01-01", amount: -100, currency: "USD" },
      { date: "2024-01-01", amount: 120, currency: "USD" },
    ],
    ledgerProjectedQuantity: 0,
    ledgerPurchasedQuantity: 10,
    ledgerSoldQuantity: 10,
    terminal: { ...active.terminal, currentValue: 999, valuationDate: "2025-01-01" },
  }], async (currency, date) => {
    requested.push(`${currency}:${date}`);
    return {
      status: "available", currency, requestedDate: date, date,
      rateToInr: 1, source: "fixture",
    };
  });
  assert.equal(result.status, "calculated");
  assert.equal(result.includedFlowCount, 2);
  assert.deepEqual(requested.sort(), ["USD:2023-01-01", "USD:2024-01-01"]);
  assert.ok(Math.abs(result.value! - 20) < 0.01);
});

test("a fully exited ledger ignores an obsolete nonzero terminal quantity", async () => {
  const result = await calculateLrsAggregateXirr([{
    ...active,
    transactions: [],
    ledgerCashFlows: [
      { date: "2023-01-01", amount: -100, currency: "USD" },
      { date: "2024-01-01", amount: 125, currency: "USD" },
    ],
    ledgerProjectedQuantity: 0,
    ledgerPurchasedQuantity: 5,
    ledgerSoldQuantity: 5,
    terminal: {
      quantity: 610, valuationQuantity: 610, currentValue: 999,
      valuationDate: "2025-01-01", currency: "USD",
    },
  }], async (currency, date) => ({
    status: "available", currency, requestedDate: date, date,
    rateToInr: 1, source: "fixture",
  }));
  assert.equal(result.status, "calculated");
  assert.equal(result.includedFlowCount, 2);
  assert.ok(Math.abs(result.value! - 25) < 0.01);
});

test("projected zero quantity does not request terminal-date FX", async () => {
  const sold = {
    ...active,
    holdingId: "zero-project",
    terminal: { ...active.terminal, quantity: 0, currentValue: 999, valuationDate: null },
    transactions: [
      trade("buy-zero", "BUY", "2024-01-01", 1, 100),
      trade("sell-zero", "SELL", "2024-06-01", 1, 120),
    ],
  };
  const dates: string[] = [];
  const result = await calculateLrsAggregateXirr([sold], async (currency, date) => {
    dates.push(date);
    return { status: "available", currency, requestedDate: date, date, rateToInr: 1, source: "fixture" };
  });
  assert.equal(result.status, "calculated");
  assert.deepEqual(dates.sort(), ["2024-01-01", "2024-06-01"]);
});

test("aggregate LRS XIRR excludes ELNs and fails closed on missing dated FX", async () => {
  const eln = { ...active, holdingId: "eln", investmentType: "ELN" };
  const result = await calculateLrsAggregateXirr([active, eln], async (currency, date) => ({
    status: date === "2025-01-01" ? "unavailable" : "available",
    currency, requestedDate: date, date: date === "2025-01-01" ? null : date,
    rateToInr: date === "2025-01-01" ? null : 80, source: "fixture",
    message: date === "2025-01-01" ? "fixture gap" : undefined,
  }));
  assert.equal(result.status, "unavailable");
  assert.equal(result.excludedElnLineageCount, 1);
  assert.match(result.reason || "", /dated FX coverage.*2025-01-01.*fixture gap/i);
});

test("aggregate LRS XIRR fails closed when one lineage history is incomplete", async () => {
  const incomplete = {
    ...active,
    holdingId: "incomplete",
    transactions: [trade("partial-buy", "BUY", "2024-01-01", 5, 10)],
  };
  let fxCalls = 0;
  const result = await calculateLrsAggregateXirr([active, incomplete], async (currency, date) => {
    fxCalls++;
    return { status: "available", currency, requestedDate: date, date, rateToInr: 80, source: "fixture" };
  });
  assert.equal(result.status, "unavailable");
  assert.match(result.reason || "", /incomplete history coverage.*reconcile/i);
  assert.equal(fxCalls, 0);
});

test("a discovered but unreconstructable lineage fails coverage explicitly", async () => {
  const result = await calculateLrsAggregateXirr([{
    ...active,
    holdingId: "metadata-less-import",
    coverageError: "Unable to reconstruct in-scope LRS lineage metadata-less-import.",
  }], async (currency, date) => ({
    status: "available", currency, requestedDate: date, date, rateToInr: 80, source: "fixture",
  }));
  assert.equal(result.status, "unavailable");
  assert.match(result.reason || "", /metadata-less-import/);
});

test("missing terminal value is unavailable rather than coerced to zero", async () => {
  const result = await calculateLrsAggregateXirr([{
    ...active,
    terminal: { ...active.terminal, currentValue: null },
    ledgerCashFlows: [{ date: "2024-01-01", amount: -100, currency: "USD" }],
    ledgerProjectedQuantity: 1,
    ledgerPurchasedQuantity: 1,
    ledgerSoldQuantity: 0,
  }], async (currency, date) => ({
    status: "available", currency, requestedDate: date, date, rateToInr: 80, source: "fixture",
  }));
  assert.equal(result.status, "unavailable");
  assert.match(result.reason || "", /terminal valuation is incomplete/i);
});
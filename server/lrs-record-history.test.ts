import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyEffectiveLrsHistoryToTerminal,
  deriveLrsDividendAmounts,
  deriveLrsHistoryAmount,
  lrsHistoryInputSchema,
  mergeLrsRecordRevisionsIntoLedger,
  resolveLrsValuationQuantity,
} from "./lrs-record-history";
import { projectHoldingLedger } from "./holding-xirr-cashflows";
import { LRS_RECORD_HISTORY_ACTIONS, isLrsSplitAction } from "@shared/lrs-record-history";

test("ELN statement value is never scaled by mixed note/notional transaction quantities", () => {
  const history = [
    { action: "BUY", quantity: 1, tradeDate: "2023-01-02" },
    { action: "BUY", quantity: 100_000, tradeDate: "2023-01-02" },
    { action: "INTEREST", quantity: null, tradeDate: "2023-07-02" },
  ] as any;
  for (const investmentType of ["ELN", "ELN (OTHER)", "ELN (FIXED COUPON RATE)"]) {
    const terminal = { quantity: 1, valuationQuantity: 1, currentValue: 105_850, valuationDate: "2024-01-02", investmentType };
    assert.deepEqual(applyEffectiveLrsHistoryToTerminal(history, terminal), terminal);
    assert.deepEqual(applyEffectiveLrsHistoryToTerminal([...history, { action: "SELL", quantity: 100_001, tradeDate: "2023-08-02" }], terminal), terminal,
      "mixed-unit history cannot silently remove a still-valued ELN");
  }
});

test("coupon input derives net income and rejects unsupported or inconsistent money fields", () => {
  const coupon = { action: "INTEREST", tradeDate: "2025-01-31", currency: "USD", grossAmount: 100, taxWithheld: 20 };
  assert.equal(lrsHistoryInputSchema.safeParse(coupon).success, true);
  for (const extra of [
    { taxWithheld: 101 }, { taxWithheld: -1 }, { grossAmount: -1 },
    { grossAmount: Infinity }, { netAmount: 1000 }, { quantity: 1 }, { price: 5 },
  ]) assert.equal(lrsHistoryInputSchema.safeParse({ ...coupon, ...extra }).success, false);
});

test("LRS terminal projection scales from the quantity represented by its valuation", () => {
  assert.equal(resolveLrsValuationQuantity({
    nativeCurrentValue: 47_527.5,
    nativeMarketPrice: 316.85,
    effectiveQuantity: 300,
  }), 150);
  assert.equal(resolveLrsValuationQuantity({
    nativeCurrentValue: 105_850,
    nativeMarketPrice: null,
    effectiveQuantity: 1,
  }), 1);

  const transactions = [
    { action: "BUY", tradeDate: "2020-09-11", quantity: 300 },
    { action: "SELL", tradeDate: "2026-08-06", quantity: 150 },
  ] as any;
  const alreadyPostSale = applyEffectiveLrsHistoryToTerminal(transactions, {
    quantity: 300,
    valuationQuantity: 150,
    currentValue: 47_527.5,
    valuationDate: "2026-08-31",
  });
  assert.equal(alreadyPostSale.quantity, 150);
  assert.equal(alreadyPostSale.currentValue, 47_527.5);

  const preSaleValuation = applyEffectiveLrsHistoryToTerminal(transactions, {
    quantity: 300,
    valuationQuantity: 300,
    currentValue: 95_055,
    valuationDate: "2026-08-31",
  });
  assert.equal(preSaleValuation.quantity, 150);
  assert.equal(preSaleValuation.currentValue, 47_527.5);
});

test("LRS record-only history validates monetary inputs", () => {
  const valid = lrsHistoryInputSchema.safeParse({
    action: "BUY", tradeDate: "2025-01-31", quantity: 2, price: 10,
    fees: 1, currency: "USD", notes: null,
  });
  assert.equal(valid.success, true);
  assert.equal(deriveLrsHistoryAmount({ action: "BUY", quantity: 2, price: 10, fees: 1 }), 21);
  assert.equal(deriveLrsHistoryAmount({ action: "SELL", quantity: 2, price: 10, fees: 1 }), 19);

  for (const input of [
    { action: "BUY", tradeDate: "2025-02-30", quantity: 1, price: 1, fees: 0, currency: "USD" },
    { action: "BUY", tradeDate: "2025-01-01", quantity: 0, price: 1, fees: 0, currency: "USD" },
    { action: "BUY", tradeDate: "2025-01-01", quantity: 1, price: -1, fees: 0, currency: "USD" },
    { action: "SELL", tradeDate: "2025-01-01", quantity: 1, price: 2, fees: 3, currency: "USD" },
  ]) {
    assert.equal(lrsHistoryInputSchema.safeParse(input).success, false);
  }
});

test("LRS record-only history validates and derives dividends server-side", () => {
  const valid = lrsHistoryInputSchema.safeParse({
    action: "DIVIDEND", tradeDate: "2025-01-31", currency: "usd",
    grossAmount: 100, taxWithheld: 15, notes: "cash distribution",
  });
  assert.equal(valid.success, true);
  if (valid.success) {
    assert.equal(valid.data.taxWithheld, 15);
  }
  assert.deepEqual(deriveLrsDividendAmounts({ grossAmount: 0.30, taxWithheld: 0.10 }), {
    grossAmount: 0.30,
    taxWithheld: 0.10,
    netAmount: 0.20,
  });
  assert.equal(
    deriveLrsDividendAmounts({ grossAmount: 250.50, taxWithheld: 25.25 }).netAmount,
    225.25,
  );

  for (const input of [
    { action: "DIVIDEND", tradeDate: "2025-01-31", currency: "USD", grossAmount: 0, taxWithheld: 0 },
    { action: "DIVIDEND", tradeDate: "2025-01-31", currency: "USD", grossAmount: 10, taxWithheld: -1 },
    { action: "DIVIDEND", tradeDate: "2025-01-31", currency: "USD", grossAmount: 10, taxWithheld: 11 },
    { action: "DIVIDEND", tradeDate: "2025-01-31", currency: "USD", grossAmount: Infinity, taxWithheld: 0 },
    { action: "DIVIDEND", tradeDate: "2025-01-31", currency: "USD", grossAmount: 10, taxWithheld: 0, amount: 999 },
    { action: "DIVIDEND", tradeDate: "2025-01-31", currency: "USD", grossAmount: 10, taxWithheld: 0, quantity: 1 },
  ]) {
    assert.equal(lrsHistoryInputSchema.safeParse(input).success, false);
  }
});

test("LRS record-only split requires an explicit nonzero signed unit adjustment", () => {
  assert.deepEqual(LRS_RECORD_HISTORY_ACTIONS, ["BUY", "SELL", "DIVIDEND", "INTEREST", "SPLIT"]);
  assert.equal(isLrsSplitAction("SPLIT"), true);
  assert.equal(isLrsSplitAction("BUY"), false);
  assert.equal(lrsHistoryInputSchema.safeParse({
    action: "SPLIT", tradeDate: "2022-07-18", quantity: 285,
    currency: "USD", notes: "Explicit split correction",
  }).success, true);
  for (const input of [
    { action: "SPLIT", tradeDate: "2022-07-18", quantity: 0, currency: "USD" },
    { action: "SPLIT", tradeDate: "2022-07-18", quantity: 285, price: 0, currency: "USD" },
    { action: "SPLIT", tradeDate: "2022-07-18", quantity: 285, fees: 0, currency: "USD" },
  ]) {
    assert.equal(lrsHistoryInputSchema.safeParse(input).success, false);
  }
});

test("correcting an imported BUY to SPLIT preserves units and removes its cash cost", () => {
  const rows = [
    {
      id: "buy-15", action: "BUY", tradeDate: "2022-07-18", quantity: 15,
      price: 2430.399, amount: 36455.984, charges: 0, currency: "USD",
      appliedHoldingId: "alphabet", portfolioId: "lrs",
    },
    {
      id: "buy-285", action: "BUY", tradeDate: "2022-07-18", quantity: 285,
      price: 2430.399, amount: 692663.7, charges: 0, currency: "USD",
      appliedHoldingId: "alphabet", portfolioId: "lrs", legKind: "SECURITY",
    },
    {
      id: "buy-285-cash", action: "BUY", tradeDate: "2022-07-18", quantity: 0,
      price: null, amount: 692663.7, signedCashAmount: -692663.7, charges: 0,
      currency: "USD", appliedHoldingId: "alphabet", portfolioId: "lrs", legKind: "CASH",
    },
    {
      id: "buy-310", action: "BUY", tradeDate: "2023-01-01", quantity: 310,
      price: 161.4, amount: 50034, charges: 0, currency: "USD",
      appliedHoldingId: "alphabet", portfolioId: "lrs",
    },
  ].map(row => ({ ...row, entityId: "entity" })) as any;
  const splitV2 = {
    recordId: "buy-285", sourceTradeTransactionId: "buy-285", holdingId: "alphabet",
    version: 2, action: "SPLIT", tradeDate: "2022-07-18", quantity: 285,
    price: null, fees: 0, amount: 0, currency: "USD", isDeleted: false,
  } as any;
  const revised = mergeLrsRecordRevisionsIntoLedger(rows, [splitV2], "alphabet", "lrs");
  const corrected = revised.find(row => row.id === "buy-285");
  assert.equal(corrected?.action, "SPLIT");
  assert.equal(corrected?.amount, 0);
  assert.equal(corrected?.price, null);
  assert.equal(revised.some(row => row.id === "buy-285-cash"), false);

  const projection = projectHoldingLedger({
    holding: { id: "alphabet", entityId: "entity", companyName: "Alphabet", quantity: 610, currency: "USD" },
    portfolioId: "lrs",
    transactions: revised,
    allowIdentityMatch: false,
  });
  assert.ok(projection);
  assert.equal(projection.netQuantity, 610);
  assert.deepEqual(projection.cashFlows.map(flow => flow.amount), [-36455.984, -50034]);

  const terminal = applyEffectiveLrsHistoryToTerminal([
    { action: "BUY", tradeDate: "2022-07-18", quantity: 15 },
    { action: "SPLIT", tradeDate: "2022-07-18", quantity: 285 },
    { action: "BUY", tradeDate: "2023-01-01", quantity: 310 },
  ] as any, {
    quantity: 610, valuationQuantity: 610, currentValue: 100_000,
    valuationDate: "2025-01-01",
  });
  assert.equal(terminal.quantity, 610);
  assert.equal(terminal.currentValue, 100_000);
});

test("latest append-only split revision wins without rewriting prior evidence", () => {
  const rows = [{
    id: "imported", action: "BUY", tradeDate: "2022-07-18", quantity: 285,
    price: 2430.399, amount: 692663.7, charges: 0, currency: "USD",
    appliedHoldingId: "alphabet", portfolioId: "lrs",
  }] as any;
  const event = (version: number, quantity: number) => ({
    recordId: "imported", sourceTradeTransactionId: "imported", holdingId: "alphabet",
    version, action: "SPLIT", tradeDate: "2022-07-18", quantity,
    price: null, fees: 0, amount: 0, currency: "USD", isDeleted: false,
  }) as any;
  const revised = mergeLrsRecordRevisionsIntoLedger(
    rows, [event(3, 300), event(2, 285)], "alphabet", "lrs",
  );
  assert.equal(revised.length, 1);
  assert.equal(revised[0].action, "SPLIT");
  assert.equal(revised[0].quantity, 300);
  assert.equal(rows[0].action, "BUY");
  assert.equal(rows[0].amount, 692663.7);
});
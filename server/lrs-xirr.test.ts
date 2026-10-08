import assert from "node:assert/strict";
import test from "node:test";
import { calculateLrsHistoryXirr } from "./lrs-xirr";
import { lrsCouponTermsCaption } from "@shared/lrs-coupon-coverage";
import type { EffectiveLrsRecordHistoryTransaction } from "./lrs-record-history";

test("INR terminal unit differences below 2000 are non-blocking, without treating USD differences as rupees", () => {
  const purchase = { ...buy(), quantity: 10, currency: "INR", tradeDate: "2023-01-01", amount: 1000, price: 100 };
  const terminal = { quantity: 9, currentValue: 900, valuationDate: "2024-01-01", currency: "INR" };
  assert.equal(calculateLrsHistoryXirr({ transactions: [purchase], terminal }).status, "calculated");
  assert.equal(calculateLrsHistoryXirr({ transactions: [purchase],
    terminal: { ...terminal, currentValue: 18000 } }).status, "unavailable");
  assert.equal(calculateLrsHistoryXirr({ transactions: [{ ...purchase, currency: "USD" }],
    terminal: { ...terminal, currency: "USD" } }).status, "unavailable");
  assert.equal(purchase.quantity, 10);
  assert.equal(terminal.quantity, 9);
});

test("bond and ELN XIRR combines net coupons with market gains, losses and redemption", () => {
  const purchase = { ...buy(), tradeDate: "2023-01-01", price: 100, amount: 1000 };
  const coupon: EffectiveLrsRecordHistoryTransaction = {
    ...dividend(), action: "INTEREST", tradeDate: "2024-01-01",
    grossAmount: 100, taxWithheld: 20, netAmount: 80, amount: 80,
  };
  const valueAt = (value: number) => ({ quantity: 10, currentValue: value, valuationDate: "2024-01-01", currency: "USD" });
  for (const [value, expected] of [[1050, 13], [900, -2], [1000, 8]]) {
    const result = calculateLrsHistoryXirr({ transactions: [purchase, coupon], terminal: valueAt(value) });
    assert.equal(result.status, "calculated");
    assert.ok(Math.abs(result.value! - expected) < 0.0001);
  }
  const redeemed = calculateLrsHistoryXirr({
    transactions: [purchase, coupon, { ...purchase, action: "SELL", tradeDate: "2024-01-01" }],
    terminal: { ...valueAt(0), quantity: 0 },
  });
  assert.ok(Math.abs(redeemed.value! - 8) < 0.0001, "redemption is cash, never an additional terminal position");
  const future = calculateLrsHistoryXirr({
    transactions: [purchase, { ...coupon, tradeDate: "2024-01-02" }], terminal: valueAt(1050),
  });
  assert.ok(Math.abs(future.value! - 5) < 0.0001);
  assert.equal(future.afterValuationFlowCount, 1);
  assert.deepEqual(future.couponPayments, [{ date: "2024-01-02", netAmount: 80, afterValuation: true }]);
  assert.deepEqual(redeemed.couponPayments, [{ date: "2024-01-01", netAmount: 80, afterValuation: false }]);
  assert.deepEqual(calculateLrsHistoryXirr({ transactions: [purchase], terminal: valueAt(1050) }).couponPayments, []);
  assert.equal(coupon.quantity, null, "a coupon does not acquire or sell units");
});

const buy = (): EffectiveLrsRecordHistoryTransaction => ({
  id: "buy-1", version: 1, metadataVersion: 1, action: "BUY",
  tradeDate: "2024-01-01", quantity: 10, price: 10, fees: 0, amount: 100,
  grossAmount: null, taxWithheld: null, netAmount: null, currency: "USD", notes: null, source: "manual",
});
const dividend = (taxWithheld = 2): EffectiveLrsRecordHistoryTransaction => ({
  id: "div-1", version: 1, metadataVersion: 1, action: "DIVIDEND",
  tradeDate: "2024-07-01", quantity: null, price: null, fees: 0, amount: 10 - taxWithheld,
  grossAmount: 10, taxWithheld, netAmount: 10 - taxWithheld, currency: "USD", notes: null, source: "manual",
});
const terminal = { quantity: 10, currentValue: 110, valuationDate: "2025-01-01", currency: "USD" };

test("missing and floating coupon terms never imply a fixed rate", () => {
  assert.match(lrsCouponTermsCaption({ name: "Bond" }), /terms not recorded/);
  assert.match(lrsCouponTermsCaption({ name: "Sumitomo floating-rate note" }), /Floating-rate.*benchmark, spread and reset terms not recorded/);
  assert.match(lrsCouponTermsCaption({ name: "Sumitomo FRN", couponRate: 5 }), /reference rate 5%.*not fixed/);
  assert.match(lrsCouponTermsCaption({ name: "Bond", couponRate: 0 }), /0%.*basis unverified/);
});

test("no receipts before a first payment is not a coverage failure or proof of no coupon due", () => {
  const result = calculateLrsHistoryXirr({ transactions: [buy()], terminal });
  assert.equal(result.status, "calculated");
  assert.deepEqual(result.couponFlows, []);
  assert.match(result.coverageExplanation, /first payment may not yet be due/);
  assert.match(result.coverageExplanation, /completeness is unverified/);
});

test("coupon breakdown exposes net withholding, terminal boundary and effective reversals", () => {
  const coupon = { ...dividend(), action: "INTEREST" as const };
  const late = { ...coupon, id: "late", tradeDate: "2025-01-02" };
  const onTerminal = { ...coupon, id: "boundary", tradeDate: terminal.valuationDate };
  const result = calculateLrsHistoryXirr({ transactions: [buy(), coupon, onTerminal, late], terminal });
  assert.deepEqual(result.couponFlows.map(row => row.treatment), ["included", "included", "after-valuation"]);
  assert.deepEqual(result.couponFlows[0], {
    id: coupon.id, date: coupon.tradeDate, currency: "USD",
    gross: 10, withheld: 2, net: 8, treatment: "included",
  });
  assert.equal(result.value, calculateLrsHistoryXirr({ transactions: [buy(), coupon, onTerminal], terminal }).value);
  // The canonical history loader removes reversed/deleted receipts before calculation.
  const reversed = calculateLrsHistoryXirr({ transactions: [buy(), late], terminal });
  assert.equal(reversed.value, calculateLrsHistoryXirr({ transactions: [buy()], terminal }).value);
  assert.equal(reversed.couponFlows.length, 1);
  const unavailable = calculateLrsHistoryXirr({ transactions: [coupon], terminal });
  assert.equal(unavailable.couponFlows[0].treatment, "unavailable");
});

test("LRS XIRR includes net dividends, not gross dividends", () => {
  const withoutDividend = calculateLrsHistoryXirr({ transactions: [buy()], terminal });
  const afterTax = calculateLrsHistoryXirr({ transactions: [buy(), dividend(2)], terminal });
  const grossEquivalent = calculateLrsHistoryXirr({ transactions: [buy(), dividend(0)], terminal });
  assert.equal(withoutDividend.status, "calculated");
  assert.equal(afterTax.status, "calculated");
  assert.ok(afterTax.value! > withoutDividend.value!);
  assert.ok(afterTax.value! < grossEquivalent.value!);
});

test("LRS XIRR accepts promoted float32 dividends without discarding withholding evidence", () => {
  for (const [gross, tax, net] of [[10, 0.1, 9.9], [1000, 999.99, 0.01]]) {
    const persisted = {
      ...dividend(), grossAmount: Math.fround(gross), taxWithheld: Math.fround(tax),
      netAmount: Math.fround(net), amount: Math.fround(net),
    };
    const result = calculateLrsHistoryXirr({ transactions: [buy(), persisted], terminal });
    assert.equal(result.status, "calculated", result.reason || "");
  }
  const inconsistent = { ...dividend(), grossAmount: 10, taxWithheld: 0.1, netAmount: 7 };
  assert.equal(calculateLrsHistoryXirr({ transactions: [buy(), inconsistent], terminal }).status, "unavailable");
});

test("LRS XIRR requires complete buy history and reconciled current units", () => {
  const dividendOnly = calculateLrsHistoryXirr({ transactions: [dividend()], terminal });
  assert.equal(dividendOnly.status, "unavailable");
  assert.match(dividendOnly.reason || "", /buy history/i);
  const unreconciled = calculateLrsHistoryXirr({
    transactions: [buy()], terminal: { ...terminal, quantity: 9 },
  });
  assert.equal(unreconciled.status, "unavailable");
  assert.match(unreconciled.reason || "", /reconcile/i);
});

test("LRS XIRR rejects missing terminal numbers instead of coercing null to zero", () => {
  const missingValue = calculateLrsHistoryXirr({
    transactions: [buy()], terminal: { ...terminal, currentValue: null },
  });
  const missingQuantity = calculateLrsHistoryXirr({
    transactions: [buy()], terminal: { ...terminal, quantity: null },
  });
  assert.equal(missingValue.status, "unavailable");
  assert.match(missingValue.reason || "", /terminal value/i);
  assert.equal(missingQuantity.status, "unavailable");
  assert.match(missingQuantity.reason || "", /current quantity/i);
  const blankValue = calculateLrsHistoryXirr({
    transactions: [buy()],
    terminal: { ...terminal, currentValue: "" as unknown as number },
  });
  const undefinedQuantity = calculateLrsHistoryXirr({
    transactions: [buy()],
    terminal: { ...terminal, quantity: undefined as unknown as number },
  });
  assert.equal(blankValue.status, "unavailable");
  assert.equal(undefinedQuantity.status, "unavailable");
});

test("LRS XIRR rejects sales before purchases but treats a same-date batch deterministically", () => {
  const sale: EffectiveLrsRecordHistoryTransaction = {
    ...buy(), id: "sale-1", action: "SELL", tradeDate: "2023-12-31",
    quantity: 1, price: 11, amount: 11,
  };
  const tooEarly = calculateLrsHistoryXirr({
    transactions: [sale, buy()], terminal: { ...terminal, quantity: 9 },
  });
  assert.equal(tooEarly.status, "unavailable");
  assert.match(tooEarly.reason || "", /sale precedes/i);

  const sameDayBuy = { ...buy(), tradeDate: "2024-01-01" };
  const sameDaySale = { ...sale, tradeDate: "2024-01-01" };
  const sameDay = calculateLrsHistoryXirr({
    // Sale sorts first by id in some projections; date-only evidence cannot
    // justify treating that arbitrary order as chronology.
    transactions: [sameDaySale, sameDayBuy],
    terminal: { ...terminal, quantity: 9 },
  });
  assert.equal(sameDay.status, "calculated");
});

test("effective edits and deletes alter LRS XIRR without mutating terminal holding", () => {
  const holding = { ...terminal };
  const original = calculateLrsHistoryXirr({ transactions: [buy(), dividend(2)], terminal: holding });
  // These are the canonical effective projections after an edit and a delete;
  // the original append-only rows are intentionally not passed to the adapter.
  const edited = calculateLrsHistoryXirr({ transactions: [buy(), dividend(5)], terminal: holding });
  const deleted = calculateLrsHistoryXirr({ transactions: [buy()], terminal: holding });
  assert.notEqual(original.value, edited.value);
  assert.notEqual(original.value, deleted.value);
  assert.deepEqual(holding, terminal);
});

test("LRS XIRR fails closed across currencies and retains future payments outside valuation", () => {
  const wrongCurrency = calculateLrsHistoryXirr({
    transactions: [buy(), { ...dividend(), currency: "EUR" }], terminal,
  });
  assert.equal(wrongCurrency.status, "unavailable");
  assert.match(wrongCurrency.reason || "", /different currency/i);
  const base = calculateLrsHistoryXirr({ transactions: [buy()], terminal });
  const future = calculateLrsHistoryXirr({
    transactions: [buy(), { ...dividend(), tradeDate: "2025-02-01" }], terminal,
  });
  assert.equal(future.status, "calculated");
  assert.equal(future.afterValuationFlowCount, 1);
  assert.equal(future.value, base.value);
});

test("LRS XIRR tolerates double money arithmetic and float32 holding units", () => {
  const decimalBuy: EffectiveLrsRecordHistoryTransaction = {
    ...buy(), quantity: 0.3, price: 100, amount: 30,
  };
  const decimalSale: EffectiveLrsRecordHistoryTransaction = {
    ...buy(), id: "sale-decimal", action: "SELL", tradeDate: "2024-02-01",
    quantity: 0.1, price: 100, amount: 10,
  };
  const decimalDividend: EffectiveLrsRecordHistoryTransaction = {
    ...dividend(), grossAmount: 0.3, taxWithheld: 0.1,
    netAmount: 0.3 - 0.1, amount: 0.3 - 0.1,
  };
  const result = calculateLrsHistoryXirr({
    transactions: [decimalBuy, decimalSale, decimalDividend],
    terminal: {
      ...terminal,
      quantity: Math.fround(0.2),
      currentValue: 25,
    },
  });
  assert.equal(result.status, "calculated");
});

test("LRS XIRR treats an explicit split as units with zero cash cost", () => {
  const split: EffectiveLrsRecordHistoryTransaction = {
    ...buy(), id: "split-1", action: "SPLIT", tradeDate: "2024-02-01",
    quantity: 90, price: null, fees: 0, amount: 0,
  };
  const withSplit = calculateLrsHistoryXirr({
    transactions: [buy(), split],
    terminal: { ...terminal, quantity: 100 },
  });
  const sameCashFlows = calculateLrsHistoryXirr({ transactions: [buy()], terminal });
  assert.equal(withSplit.status, "calculated");
  assert.equal(withSplit.includedFlowCount, 2);
  // A split does not add a third cash flow or the imported BUY's former cost.
  assert.equal(withSplit.value, sameCashFlows.value);
});
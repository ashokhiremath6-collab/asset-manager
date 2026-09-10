import assert from "node:assert/strict";
import test from "node:test";
import {
  loadEffectiveLrsLedgerCashFlows, loadEffectiveLrsRecordHistory,
  type LrsHistoryReadSnapshot,
} from "./lrs-record-history";
import { calculateLrsAggregateXirr } from "./lrs-aggregate-xirr";
import type { TenantDbTx } from "./tenantContext";

const tx = new Proxy({}, { get() { throw new Error("A batch reader must not issue per-holding SQL"); } }) as TenantDbTx;
function evidence(trades: any[], events: any[] = [], quantity = 15): LrsHistoryReadSnapshot {
  const holding: any = { id: "holding", companyName: "Fixture stock", quantity, currency: "USD" };
  return {
    tenantId: "tenant",
    rows: [{
      holding, metadata: null,
      portfolio: { id: "portfolio", tenantId: "tenant", currency: "USD", type: "FOREIGN_STOCKS" } as any,
      snapshotAsOfDate: "2025-01-01",
    }],
    correctedHoldings: new Map([["holding", holding]]),
    trades: trades.map(row => ({
      appliedHoldingId: "holding", tenantId: "tenant", portfolioId: "portfolio",
      currency: "USD", tradeDate: "2024-01-01", ...row,
    })) as any[],
    events: events.map(row => ({
      holdingId: "holding", tenantId: "tenant", currency: "USD", tradeDate: "2024-06-01",
      version: 2, fees: 0, ...row,
    })) as any[],
  };
}

test("a revised cash row survives deleted security/reversal rows in the same history used by individual XIRR", async () => {
  const snapshot = evidence([
    { id: "buy", action: "BUY", quantity: 30, price: 10, amount: 300 },
    { id: "sale", action: "SELL", quantity: 15, price: 12, amount: 180, legKind: "SECURITY", linkedEventId: "event" },
    { id: "cash", action: "SELL", quantity: 0, price: null, amount: 180, legKind: "CASH", linkedEventId: "event" },
    { id: "reversal", action: "BUY", quantity: 15, price: 12, amount: -180, reversalOfTransactionId: "sale" },
  ], [
    { recordId: "sale", sourceTradeTransactionId: "sale", action: "SELL", quantity: 15, price: 12, amount: 180, isDeleted: true },
    { recordId: "reversal", sourceTradeTransactionId: "reversal", action: "BUY", quantity: 15, price: 12, amount: 180, isDeleted: true },
    { recordId: "cash", sourceTradeTransactionId: "cash", action: "SELL", quantity: 15, price: 12, amount: 180, isDeleted: false },
  ]);
  const before = JSON.stringify(snapshot);
  const history = await loadEffectiveLrsRecordHistory(tx, "tenant", "holding", snapshot);
  assert.deepEqual(history?.map(row => [row.id, row.action, row.quantity]), [
    ["buy", "BUY", 30], ["cash", "SELL", 15],
  ]);
  const result = await calculateLrsAggregateXirr([{
    holdingId: "holding", entityId: null, advisorId: null, investmentType: "ORDINARY SHARES",
    isActive: true, transactions: history!,
    terminal: { quantity: 15, currentValue: 225, valuationDate: "2025-01-01", currency: "USD" },
  }], async (currency, date) => ({
    status: "available", currency, requestedDate: date, date, rateToInr: 80, source: "fixture",
  }));
  assert.equal(result.status, "calculated");
  assert.equal(result.includedFlowCount, 3);
  assert.equal(JSON.stringify(snapshot), before);
});

test("category native scope does not double-count an INR entry alongside complete native units; default scope stays unchanged", async () => {
  const snapshot = evidence([
    { id: "native", action: "BUY", quantity: 15, price: 10, amount: 150 },
    { id: "inr", action: "BUY", quantity: 15, price: 10.03, amount: 150.45, currency: "INR" },
  ]);
  const native = await loadEffectiveLrsLedgerCashFlows(tx, "tenant", "holding", undefined, "2025-01-01", {
    nativeOnly: true, snapshot,
  });
  assert.equal(native?.projectedQuantity, 15);
  assert.equal(native?.cashFlows.length, 1);
  const legacy = await loadEffectiveLrsLedgerCashFlows(tx, "tenant", "holding", undefined, undefined, { snapshot });
  assert.equal(legacy?.projectedQuantity, 30, "headline retains its existing policy");
});

test("wrong-currency-only history gives an actionable blocker rather than relabelling money", async () => {
  const snapshot = evidence([{ id: "inr", action: "BUY", quantity: 15, price: 10, amount: 150, currency: "INR" }]);
  let reason: string | null | undefined;
  const result = await loadEffectiveLrsLedgerCashFlows(tx, "tenant", "holding", diagnostic => {
    reason = diagnostic.reasonCode;
  }, "2025-01-01", { nativeOnly: true, snapshot });
  assert.equal(result?.cashFlows.length, 0);
  assert.match(reason!, /recorded in INR.*holding currency is USD/);
});

test("request-local evidence cannot be used by another tenant", async () => {
  await assert.rejects(loadEffectiveLrsRecordHistory(tx, "other-tenant", "holding", evidence([])), /tenant mismatch/);
});

test("manual coupons retain deduplicated imported income and ELN subtotals use dated FX without changing headline eligibility", async () => {
  const snapshot = evidence([
    { id: "buy", action: "BUY", quantity: 15, price: 10, amount: 150 },
    { id: "coupon", action: "INTEREST", quantity: 0, amount: 5, linkedEventId: "coupon-event", legKind: "SECURITY", tradeDate: "2024-06-01" },
    { id: "coupon-cash", action: "INTEREST", quantity: 0, amount: 5, linkedEventId: "coupon-event", legKind: "CASH", tradeDate: "2024-06-01" },
    { id: "void-coupon", action: "INTEREST", quantity: 0, amount: 999, tradeDate: "2024-06-01" },
    { id: "void-reversal", action: "INTEREST", quantity: 0, amount: -999, reversalOfTransactionId: "void-coupon", tradeDate: "2024-06-01" },
  ], [{ recordId: "manual-coupon", action: "INTEREST", quantity: null, price: null, fees: 0, grossAmount: 5, taxWithheld: 1, netAmount: 4, amount: 4 }]);
  const before = JSON.stringify(snapshot);
  const transactions = await loadEffectiveLrsRecordHistory(tx, "tenant", "holding", snapshot);
  assert.equal(transactions!.length, 3);
  assert.equal(transactions!.find(row => row.id === "coupon")?.grossAmount, null, "unknown imported withholding is not invented");
  const lineage = {
    holdingId: "holding", entityId: null, advisorId: null, investmentType: "ELN",
    isActive: true, transactions: transactions!,
    terminal: { quantity: 15, currentValue: 165, valuationDate: "2025-01-01", currency: "USD" },
  };
  const fx = async (currency: string, date: string) => ({
    status: "available" as const, currency, requestedDate: date, date,
    rateToInr: date === "2024-01-01" ? 80 : date === "2024-06-01" ? 85 : 90, source: "fixture",
  });
  const subtotal = await calculateLrsAggregateXirr([lineage], fx, { includeEln: true });
  assert.equal(subtotal.status, "calculated", subtotal.reason || "");
  assert.equal(subtotal.includedFlowCount, 4);
  const r = subtotal.value! / 100;
  const days = (date: string) => (Date.parse(date) - Date.parse("2024-01-01")) / 86_400_000;
  const npv = -150 * 80 + 9 * 85 / (1 + r) ** (days("2024-06-01") / 365)
    + 165 * 90 / (1 + r) ** (days("2025-01-01") / 365);
  assert.ok(Math.abs(npv) < 0.01);
  const headlineDefault = await calculateLrsAggregateXirr([lineage], fx);
  assert.equal(headlineDefault.excludedElnLineageCount, 1, "headline policy remains deferred and unchanged");
  assert.equal(JSON.stringify(snapshot), before);
});
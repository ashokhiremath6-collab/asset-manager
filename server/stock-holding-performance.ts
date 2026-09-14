import { assetDateToIso } from "@shared/asset-date";
import type { AssetPerformanceComparison } from "@shared/asset-performance";
import { calculateXIRR } from "@shared/xirr";
import type { DailyQuote } from "./daily-quote";
import { buildHoldingLedgerCashFlows, selectCurrentLedgerVersions, holdingCashFlowIdentityKey, tradeCashFlowIdentityKey } from "./holding-xirr-cashflows";

type LedgerOptions = Parameters<typeof buildHoldingLedgerCashFlows>[0];
export function stockHoldingValuation(options: {
  holding: { quantity?: number | null; currentValue?: number | null };
  quote?: DailyQuote; snapshotDate: string; currency: string | null;
}) {
  const { holding, quote, currency } = options;
  const priced = !!quote && quote.currency === currency && Number.isFinite(quote.price) && quote.price > 0;
  const observed = quote?.observedAt ? new Date(quote.observedAt) : null;
  return {
    date: priced
      ? observed && Number.isFinite(observed.getTime()) ? observed.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : null
      : assetDateToIso(options.snapshotDate),
    value: priced ? Math.round(Number(holding.quantity) * quote!.price * 100) / 100 : holding.currentValue ?? null,
  };
}
export function calculateStockHoldingPerformance(options: LedgerOptions & {
  holding: LedgerOptions["holding"] & { purchaseDate?: string | null; purchaseValue?: number | null; currentValue?: number | null };
  quote?: DailyQuote; snapshotDate: string; currency: string | null;
}): AssetPerformanceComparison & { terminalValue: number | null } {
  const { holding, quote, currency } = options;
  const { date, value } = stockHoldingValuation(options);
  const result: AssetPerformanceComparison & { terminalValue: number | null } = {
    rateUnit: "percentage-points", calculatedXirr: null, reportedXirr: null,
    asOfDate: date, terminalValue: value, calculationStatus: "unavailable",
    calculationBasis: "Calculated from the currently saved investment history and the displayed dated valuation.",
    unavailableReason: "A valid investment currency and dated valuation are required.",
  };
  if (!currency || !date || value == null || !Number.isFinite(value) || value <= 0) return result;
  const current = selectCurrentLedgerVersions(options.transactions.filter(t =>
    t.portfolioId === options.portfolioId && (t.entityId || null) === (holding.entityId || null) &&
    (t.appliedHoldingId === holding.id ||
      (options.allowIdentityMatch && tradeCashFlowIdentityKey(t) === holdingCashFlowIdentityKey(holding)))));
  const eligible = current.filter(t => {
    const d = assetDateToIso(t.valueDate || t.tradeDate);
    return !d || d <= date;
  });
  result.afterValuationFlowCount = current.length - eligible.length;
  let flows = current.length && eligible.every(t => t.currency?.toUpperCase() === currency)
    ? buildHoldingLedgerCashFlows({ ...options, transactions: eligible }) : null;
  if (!current.length) {
    const purchaseDate = assetDateToIso(holding.purchaseDate);
    if (purchaseDate && purchaseDate < date && holding.purchaseValue != null && holding.purchaseValue > 0) {
      flows = [{ date: new Date(`${purchaseDate}T00:00:00Z`), amount: -holding.purchaseValue }];
    }
  }
  if (!flows?.length) return { ...result, unavailableReason: "The saved purchase details or transactions do not support a calculation at this valuation date." };
  const cashFlows = [...flows, { date: new Date(`${date}T00:00:00Z`), amount: value }];
  const rate = calculateXIRR(cashFlows);
  return { ...result, calculatedXirr: rate == null ? null : rate * 100,
    includedFlowCount: cashFlows.length, calculationStatus: rate == null ? "unavailable" : "ok",
    unavailableReason: rate == null ? "No valid XIRR could be calculated from the current cash flows." : null };
}
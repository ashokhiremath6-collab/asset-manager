import { assetDateToIso } from "@shared/asset-date";
import type { AssetPerformanceComparison } from "@shared/asset-performance";
import type { DailyQuote } from "./daily-quote";
import { quoteDate } from "./daily-quote";
import { buildHoldingLedgerCashFlows, selectCurrentLedgerVersions, holdingCashFlowIdentityKey, tradeCashFlowIdentityKey } from "./holding-xirr-cashflows";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";
import { explicitInvestmentLinkIssue, matchesInvestmentHistoryRow } from "./investment-history-association";

type LedgerOptions = Parameters<typeof buildHoldingLedgerCashFlows>[0];
export function stockHoldingValuation(options: {
  holding: { quantity?: number | null; currentValue?: number | null; rawRowJson?: unknown };
  quote?: DailyQuote; snapshotDate: string; currency: string | null;
  quoteSymbol?: string | null;
}) {
  const { holding, quote, currency, quoteSymbol } = options;
  const observedDate = quoteSymbol ? quoteDate(quote, quoteSymbol) : null;
  const observed = quote?.observedAt ? new Date(quote.observedAt) : null;
  const fallbackObservedDate = observedDate || (observed && Number.isFinite(observed.getTime())
    ? observed.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : null);
  const statementDate = assetDateToIso(options.snapshotDate);
  const quoteAtOrAfterStatement = !fallbackObservedDate || !statementDate || fallbackObservedDate >= statementDate;
  const priced = !!quote && quote.currency === currency && Number.isFinite(quote.price)
    && quote.price > 0 && quoteAtOrAfterStatement;
  return {
    date: priced
      ? fallbackObservedDate
      : assetDateToIso((holding.rawRowJson as any)?.mergerValuationDate || options.snapshotDate),
    value: priced ? Math.round(Number(holding.quantity) * quote!.price * 100) / 100 : holding.currentValue ?? null,
  };
}
export function calculateStockHoldingPerformance(options: LedgerOptions & {
  holding: LedgerOptions["holding"] & { purchaseDate?: string | null; purchaseValue?: number | null; currentValue?: number | null; workingHistoryIssue?: string };
  quote?: DailyQuote; snapshotDate: string; currency: string | null;
  quoteSymbol?: string | null;
  acceptedValuation?: { asOfDate?: string | null; value?: number | null };
  terminalValue?: number | null;
}): AssetPerformanceComparison & { terminalValue: number | null } {
  const { holding, quote, currency } = options;
  const accepted = options.acceptedValuation;
  const fallback = stockHoldingValuation(options);
  const date = accepted ? accepted.asOfDate ?? null : fallback.date;
  const value = accepted
    ? (options.terminalValue ?? accepted.value ?? null)
    : (options.terminalValue ?? fallback.value);
  const result: AssetPerformanceComparison & { terminalValue: number | null } = {
    rateUnit: "percentage-points", calculatedXirr: null, reportedXirr: null,
    asOfDate: date, terminalValue: value, calculationStatus: "unavailable",
    calculationBasis: "Calculated from the currently saved investment history and the displayed dated valuation.",
    unavailableReason: "A valid investment currency and dated valuation are required.",
  };
  if (!currency || !date || value == null || !Number.isFinite(value) || value <= 0) return result;
  if (holding.workingHistoryIssue) return { ...result, unavailableReason: holding.workingHistoryIssue };
  // Resolve the whole correction chain before narrowing it to this position.
  const active = selectCurrentLedgerVersions(options.transactions);
  const issue = active.map(t => explicitInvestmentLinkIssue(t, { ...holding, currency }, options.portfolioId)).find(Boolean);
  if (issue) return { ...result, unavailableReason: issue };
  const current = active.filter(t =>
    matchesInvestmentHistoryRow(t, { ...holding, currency }, options.portfolioId, options.allowIdentityMatch));
  const eligible = current.filter(t => {
    const d = assetDateToIso(t.valueDate || t.tradeDate);
    return !d || d <= date;
  });
  result.afterValuationFlowCount = current.length - eligible.length;
  if (current.some(t => t.currency?.toUpperCase() !== currency)) return result;
  const valued = { ...holding, workingHistoryKey: holding.id, portfolioId: options.portfolioId, currency, currentValue: value, terminalDate: date };
  const prepared = prepareDirectStockWorkingHistory([valued], current as any[], options.allowIdentityMatch);
  const report = buildDirectEquityCompleteHistory({
    holdings: [valued], ledgerRows: prepared, terminalDate: date,
  });
  const position = report.currencies.find(c => c.currency === currency)?.securities[0];
  const rate = position?.xirrPct ?? null;
  return { ...result, calculatedXirr: rate,
    includedFlowCount: position?.flowCount || 0, calculationStatus: rate == null ? "unavailable" : "ok",
    unavailableReason: rate == null
      ? position?.reconciliation.warnings[0] || "The saved purchase details or transactions do not support a calculation at this valuation date."
      : null };
}
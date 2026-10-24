import { isLiveQuoteEligibleHolding } from "./live-quote-symbol";
import { stockHoldingValuation } from "./stock-holding-performance";
import type { HistoricalHoldingValue } from "./historical-gains-valuation";

/** Shared evidence for the asset section and the portfolio's dated stock adapter. */
export async function loadDatedStockCurrentValues(input: {
  holdings: any[];
  today: string;
  resolveSymbol: (holding: any) => string | undefined;
  getQuotes: (symbols: string[]) => Promise<Record<string, Parameters<typeof stockHoldingValuation>[0]["quote"]>>;
}): Promise<Map<string, HistoricalHoldingValue | null>> {
  const symbols = new Map<string, string>();
  for (const holding of input.holdings) {
    if (holding.workingHistoryIssue || !isLiveQuoteEligibleHolding(holding, "DIRECT_EQUITY")) continue;
    const symbol = input.resolveSymbol(holding);
    if (symbol) symbols.set(holding.id, symbol);
  }
  const quotes = symbols.size ? await input.getQuotes([...new Set(symbols.values())]) : {};
  return new Map(input.holdings.map(holding => {
    const symbol = symbols.get(holding.id);
    const mark = stockHoldingValuation({
      holding, quote: symbol ? quotes[symbol] : undefined,
      currency: holding.currency, snapshotDate: holding.snapshotDate, quoteSymbol: symbol,
    });
    return [holding.id, mark.value != null && Number.isFinite(mark.value) && mark.date && mark.date <= input.today
      ? { marketValue: mark.value, priceDate: mark.date, source: "current_stock_mark" as const } : null];
  }));
}

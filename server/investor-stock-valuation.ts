import { projectCurrentStockValuation } from "./current-stock-valuation";
import { isLiveQuoteEligibleHolding } from "./live-quote-symbol";
import type { DailyQuote } from "./daily-quote";

export type InvestorStockPricing = {
  resolveSymbol: (holding: any, market?: string | null) => string | undefined;
  getQuotes: (symbols: string[]) => Promise<Record<string, DailyQuote>>;
};

// Read-only: reuse the main stock valuation policy, after owner filtering.
export async function valueInvestorStocks(
  holdings: any[], portfolio: any, snapshotDate: string | null,
  pricing: InvestorStockPricing, now = new Date(),
) {
  const symbols = new Map<string, string>();
  for (const holding of holdings) {
    if (holding.workingHistoryIssue || !isLiveQuoteEligibleHolding(holding, portfolio.type)) continue;
    // This view currently shares the domestic stock register, not LRS FX accounting.
    if ((holding.currency || portfolio.currency || "INR") !== "INR") continue;
    const symbol = pricing.resolveSymbol(holding, portfolio.market);
    if (symbol) symbols.set(holding.id, symbol);
  }
  const quotes = symbols.size ? await pricing.getQuotes([...new Set(symbols.values())]) : {};
  return projectCurrentStockValuation({
    holdings, portfolio, snapshotDate, now, partial: true,
    quoteForHolding: holding => {
      const symbol = symbols.get(holding.id);
      return { symbol, quote: symbol ? quotes[symbol] : undefined };
    },
    fxForCurrency: currency => currency === "INR" ? {
      status: "available", currency: "INR", rateToInr: 1,
      requestedDate: now.toISOString().slice(0, 10), date: now.toISOString().slice(0, 10),
      source: "Indian rupee (identity rate)",
    } : undefined,
  }).holdings;
}

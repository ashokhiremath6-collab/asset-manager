import { resolveInvestmentCurrency } from "@shared/investment-currency";
import { aggregateHoldingInrProjection, valueLiveHolding } from "./live-holding-valuation";

type Quote = Parameters<typeof valueLiveHolding>[2];
type Fx = Parameters<typeof valueLiveHolding>[3];

/** Surface the actual missing input, rather than suggesting FX failed for INR. */
export function incompleteStockInrReasons(holdings: Array<Record<string, any>>): string[] {
  return holdings.filter(h => h.currentValueInr == null
    || !Number.isFinite(Number(h.currentValueInr))).map(h => {
    const name = h.companyName || "Unnamed investment";
    const reason = h.livePricingUnavailableReason
      || "No usable recorded value or verified dated valuation is available";
    return `${name}: INR value unavailable — ${reason}`;
  });
}

/**
 * Read-only current-stock projection shared by holdings and Dashboard.
 * Quote/FX selection is supplied from already-loaded, dated evidence. This
 * function neither reads providers nor writes or reconstructs transactions.
 */
export function projectCurrentStockValuation(input: {
  holdings: Array<Record<string, any>>;
  portfolio: Record<string, any>;
  snapshotDate?: string | null;
  snapshotValue?: unknown;
  snapshotFxRate?: number | null;
  partial?: boolean;
  now: Date;
  quoteForHolding: (holding: Record<string, any>) => { symbol?: string; quote?: Quote };
  fxForCurrency: (currency: string) => Fx;
}) {
  const holdings = input.holdings.map(holding => {
    const { symbol, quote } = input.quoteForHolding(holding);
    const currency = resolveInvestmentCurrency(holding, input.portfolio);
    return valueLiveHolding({
      ...holding,
      asOfDate: holding.__snapshotAsOfDate || holding.asOfDate || input.snapshotDate || null,
    }, input.portfolio, quote, currency ? input.fxForCurrency(currency) : undefined,
    { quoteSymbol: symbol, now: input.now });
  });
  return {
    holdings,
    projection: aggregateHoldingInrProjection({
      holdings,
      snapshotValue: input.snapshotValue,
      snapshotCurrency: input.portfolio.currency || "INR",
      snapshotFxRate: input.snapshotFxRate,
      partial: input.partial,
    }),
  };
}

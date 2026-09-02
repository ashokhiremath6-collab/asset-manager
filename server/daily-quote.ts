export type DailyQuote = {
  price: number;
  currency: string | null;
  source?: "screener" | "yahoo";
  observedAt?: string;
};

export function retainDailyQuoteProvenance(quote: DailyQuote): DailyQuote {
  return {
    price: quote.price,
    currency: quote.currency,
    ...(quote.source ? { source: quote.source } : {}),
    ...(quote.observedAt ? { observedAt: quote.observedAt } : {}),
  };
}
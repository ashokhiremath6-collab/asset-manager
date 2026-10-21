/**
 * Display classification only: never use this to resolve a price or mutate the
 * security master. Require an ETF identity plus recognizable equity exposure.
 * Unknown ETFs stay in their existing fund register rather than being guessed.
 */
export function isEquityEtfHolding(holding: { companyName?: string | null; name?: string | null }): boolean {
  const name = (holding.companyName || holding.name || "").toLowerCase()
    .replace(/([a-z])bees\b/g, "$1 bees")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!name || /\b(fof|fund of funds|fund of fund|gold|silver|commodity|commodities|liquid|overnight|money market|bond|bonds|gilt|treasury|tbill|t bill|duration|bharat bond|debt|fixed income)\b/.test(name)) return false;
  const isEtf = /\b(etf|exchange traded fund|bees)\b/.test(name);
  const isEquity = /\b(nifty|sensex|equity|equities|bank|banking|it|pharma|healthcare|auto|consumption|financial|manufacturing|infrastructure|midcap|smallcap|nasdaq|s p 500|hang seng)\b/.test(name);
  return isEtf && isEquity;
}

/** Display-only split of an already scoped and valued fund account. Never adds wealth. */
export function partitionEquityEtfValue<T extends {
  companyName?: string | null; name?: string | null; currentValueInr?: number | null;
}>(valueInr: number, holdings: T[]) {
  const etfs = holdings.filter(isEquityEtfHolding);
  if (!etfs.length) return [{ assetClass: "Mutual Funds", valueInr, holdings }];
  if (etfs.some(row => typeof row.currentValueInr !== "number" || !Number.isFinite(row.currentValueInr))) {
    throw new Error("Equity ETF classification requires the account's valued INR holdings.");
  }
  const etfValue = etfs.reduce((sum, row) => sum + row.currentValueInr!, 0);
  if (!Number.isFinite(valueInr) || etfValue < 0 || etfValue > valueInr + 0.02) {
    throw new Error("Equity ETF values do not reconcile with their fund account.");
  }
  // Preserve any snapshot residual with its source fund account; never assign it
  // to an ETF or use it to infer an ETF sale.
  return [
    { assetClass: "Mutual Funds", valueInr: valueInr - etfValue, holdings: holdings.filter(row => !isEquityEtfHolding(row)) },
    { assetClass: "Equity ETFs", valueInr: etfValue, holdings: etfs },
  ];
}
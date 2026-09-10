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
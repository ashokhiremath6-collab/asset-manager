// Nasdaq's listing directory confirms the symbols; the DBS statement ISINs
// identify the exact shares. These are chart links only, not quote candidates.
// https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt
const LRS_CHART_TICKER_BY_ISIN = new Map([
  ["US11135F1012", "AVGO"],
  ["US00246W1036", "AXTI"],
  ["US7731211089", "RKLB"],
  ["US83406F1021", "SOFI"],
]);

function normalizeIsin(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

/** Fallback for holdings without an approved directory match or link. */
export function resolveLrsChartOnlyTicker(holding: {
  isin?: string | null;
  rawRowJson?: unknown;
}): string | undefined {
  const isin = normalizeIsin(holding.isin);
  const raw = holding.rawRowJson;
  const statementIsin = normalizeIsin(raw && typeof raw === "object" && "ISIN" in raw ? raw.ISIN : null);
  if (isin && statementIsin && isin !== statementIsin) return undefined;
  return LRS_CHART_TICKER_BY_ISIN.get(isin || statementIsin);
}

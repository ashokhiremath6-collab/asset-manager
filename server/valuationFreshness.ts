export type PortfolioValuationSource = "cached" | "statement" | "mixed";

// Keep the existing freshness helpers available to server callers while
// exposing the app-wide dated valuation contract from one server import too.
export {
  buildValuationMark,
  summarizeValuations,
  type ValuationFxMark,
  type ValuationMark,
  type ValuationMarkInput,
  type ValuationMarkSource,
  type ValuationMarkStatus,
  type ValuationSummary,
} from "@shared/valuation-mark";

export function classifyValuationSource(
  pricedHoldings: number,
  eligibleHoldings: number,
): PortfolioValuationSource | undefined {
  if (eligibleHoldings <= 0) return undefined;
  if (pricedHoldings <= 0) return "statement";
  return pricedHoldings >= eligibleHoldings ? "cached" : "mixed";
}

function parsePriceDate(value: string | null | undefined): number {
  if (!value) return Number.NEGATIVE_INFINITY;
  const direct = Date.parse(value);
  if (Number.isFinite(direct)) return direct;
  const parsed = Date.parse(value.replace(/-/g, " "));
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

export function latestValuationDate(values: Array<string | null | undefined>): string | null {
  let latest: string | null = null;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    const ms = parsePriceDate(value);
    if (value && ms > latestMs) {
      latest = value;
      latestMs = ms;
    }
  }
  return latest;
}

export function isValuationDateStale(
  value: string | null | undefined,
  now = Date.now(),
  maxAgeMs = 4 * 24 * 60 * 60 * 1000,
): boolean {
  const parsed = parsePriceDate(value);
  return !Number.isFinite(parsed) || now - parsed > maxAgeMs;
}
import { toYahooTicker } from "./financial-data";

const KNOWN_LISTED_NAME_ALIASES: Record<string, string> = {
  "banco india": "BANCOINDIA.NS",
  "bansal wires": "BANSALWIRE.NS",
  "cholamandalam investment and finance company": "CHOLAFIN.NS",
  "lemontree hotels": "LEMONTREE.NS",
};

export function normalizeQuoteCompanyName(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[.,()]/g, " ")
    .replace(/\s+(ltd|limited|pvt|private)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Build a collision-safe normalized-name → ticker map. Imported register names
// often differ slightly from exchange names, so known high-confidence aliases
// are included without fuzzy matching.
export function buildCompanyTickerMap(companies: any[]): Record<string, string> {
  const map: Record<string, string> = {};
  const ambiguous = new Set<string>();
  const add = (name: string, ticker: string) => {
    const key = normalizeQuoteCompanyName(name);
    if (!key || ambiguous.has(key)) return;
    if (map[key] && map[key] !== ticker) {
      delete map[key];
      ambiguous.add(key);
      return;
    }
    map[key] = ticker;
  };

  for (const company of companies) {
    if (company?.ticker && company?.name) add(company.name, company.ticker);
  }
  for (const [name, ticker] of Object.entries(KNOWN_LISTED_NAME_ALIASES)) {
    if (!ambiguous.has(normalizeQuoteCompanyName(name))) add(name, ticker);
  }
  return map;
}

export function resolveQuoteSymbol(
  holding: any,
  companyTickers: Record<string, string>,
  portfolioMarket?: string | null,
): string | undefined {
  let raw: string | null = holding.ticker || null;
  if (!raw && holding.companyName) {
    raw = companyTickers[normalizeQuoteCompanyName(holding.companyName)] || null;
  }
  if (!raw || raw.toUpperCase().includes("-UNLISTED")) return undefined;
  return toYahooTicker(raw, holding.market || portfolioMarket || null);
}
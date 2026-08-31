export type FtFundSearchResult = {
  name: string;
  symbol: string;
  isin: string;
  currency: string;
  exchange: "FT Funds";
  instrumentKind: "MUTUALFUND";
  provider: "FT_FUNDS";
};

export type FtFundQuote = {
  providerInstrumentKey: string;
  name: string;
  isin: string;
  price: number;
  currency: string;
  marketDate: string;
};

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&ndash;/g, "–")
    .replace(/&mdash;/g, "—")
    .replace(/&nbsp;/g, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseFtDate(value: string): string | null {
  const match = value.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})\s+(\d{4})\b/i);
  if (!match) return null;
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const month = months.indexOf(match[1].toLowerCase());
  const day = Number(match[2]);
  const year = Number(match[3]);
  if (month < 0 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month, day));
  if (
    date.getUTCFullYear() !== year
    || date.getUTCMonth() !== month
    || date.getUTCDate() !== day
  ) return null;
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function parseFtFundSearchHtml(html: string): FtFundSearchResult[] {
  const items = new Map<string, FtFundSearchResult>();
  const pattern = /<a[^>]+href="\/data\/funds\/tearsheet\/summary\?s=([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html)) !== null) {
    const symbol = decodeURIComponent(match[1]).toUpperCase();
    const symbolMatch = symbol.match(/^([A-Z]{2}[A-Z0-9]{10}):([A-Z]{3})$/);
    if (!symbolMatch) continue;
    const name = decodeHtml(match[2]);
    if (!name) continue;
    items.set(symbol, {
      name,
      symbol,
      isin: symbolMatch[1],
      currency: symbolMatch[2],
      exchange: "FT Funds",
      instrumentKind: "MUTUALFUND",
      provider: "FT_FUNDS",
    });
  }
  return Array.from(items.values()).slice(0, 30);
}

export function parseFtFundSummaryHtml(html: string, providerInstrumentKey: string): FtFundQuote | null {
  const key = providerInstrumentKey.toUpperCase();
  const keyMatch = key.match(/^([A-Z]{2}[A-Z0-9]{10}):([A-Z]{3})$/);
  if (!keyMatch) return null;
  const nameMatch = html.match(/<h1[^>]*mod-tearsheet-overview__header__name[^>]*>([\s\S]*?)<\/h1>/i);
  const priceMatch = html.match(/>Price\s*\(([A-Z]{3})\)<\/span>\s*<span[^>]*mod-ui-data-list__value[^>]*>([\d,.]+)<\/span>/i);
  const dateMatch = html.match(/Data delayed[^<]*,\s*as of\s+([A-Za-z]{3}\s+\d{1,2}\s+\d{4})/i);
  const marketDate = dateMatch ? parseFtDate(dateMatch[1]) : null;
  const price = priceMatch ? Number(priceMatch[2].replace(/,/g, "")) : Number.NaN;
  const currency = priceMatch?.[1]?.toUpperCase();
  if (!nameMatch || !marketDate || !Number.isFinite(price) || price <= 0 || currency !== keyMatch[2]) return null;
  return {
    providerInstrumentKey: key,
    name: decodeHtml(nameMatch[1]),
    isin: keyMatch[1],
    price,
    currency,
    marketDate,
  };
}

async function fetchFtHtml(path: string): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const response = await fetch(`https://markets.ft.com${path}`, {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; EquityDecisionDesk/1.0)",
          "Accept": "text/html,application/xhtml+xml",
          "Accept-Language": "en-GB,en;q=0.9",
        },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`FT Funds returned ${response.status}`);
      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 400));
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("FT Funds request failed");
}

export async function searchFtFunds(query: string): Promise<FtFundSearchResult[]> {
  const html = await fetchFtHtml(`/data/search?query=${encodeURIComponent(query)}`);
  return parseFtFundSearchHtml(html);
}

export async function fetchFtFundQuote(providerInstrumentKey: string): Promise<FtFundQuote | null> {
  const key = providerInstrumentKey.toUpperCase();
  const html = await fetchFtHtml(`/data/funds/tearsheet/summary?s=${encodeURIComponent(key)}`);
  return parseFtFundSummaryHtml(html, key);
}
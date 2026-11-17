import { resolveVerifiedQuoteSymbol } from "./live-quote-symbol";

type ResearchCompany = {
  name: string;
  ticker?: string | null;
  exchange?: string | null;
  market?: string | null;
};

/** Research-only identity overlay. Never writes the global security directory. */
export function researchIdentity(
  company: ResearchCompany,
  market: "India" | "LRS",
  trustedTickers: Record<string, string> = {},
) {
  const ticker = company.ticker?.trim() ||
    resolveVerifiedQuoteSymbol(company) ||
    trustedTickers[company.name] || null;
  if (!ticker) return { ticker: null, exchange: null, market: company.market || market };
  const indian = /\.(NS|BO)$/i.test(ticker);
  // A market selector must not redirect a known security to another exchange.
  if ((market === "India") !== indian) {
    return { ticker: null, exchange: null, market: company.market || (indian ? "India" : "LRS") };
  }
  return {
    ticker,
    exchange: company.exchange || (indian ? (ticker.endsWith(".BO") ? "BSE" : "NSE") : undefined),
    market: indian ? "India" : company.market || "US",
  };
}

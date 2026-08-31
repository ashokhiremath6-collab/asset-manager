import type { InstrumentIdentityResolution } from "@shared/schema";
import type { GainsHolding, GainsPortfolio } from "./historical-gains-valuation";
import { findInternationalFundMapping } from "./lrs-fund-pricing";
import { findListedSecurityMapping } from "./lrs-listed-pricing";

function rawExactFields(holding: GainsHolding): {
  isin: string | null;
  ticker: string | null;
  schemeCode: string | null;
  exchange: string | null;
} {
  const raw = holding.rawRowJson && typeof holding.rawRowJson === "object"
    ? holding.rawRowJson as Record<string, unknown>
    : {};
  const rawIsin = holding.isin ?? raw.isin ?? raw.ISIN;
  const isin = typeof rawIsin === "string" && /^[A-Za-z]{2}[A-Za-z0-9]{10}$/.test(rawIsin.trim())
    ? rawIsin.trim().toUpperCase()
    : null;
  const rawTicker = holding.ticker ?? raw.ticker ?? raw.symbol;
  const ticker = typeof rawTicker === "string" && rawTicker.trim()
    ? rawTicker.trim().toUpperCase()
    : null;
  const rawSchemeCode = holding.schemeCode ?? raw.schemeCode ?? raw.scheme_code;
  const schemeCode = rawSchemeCode != null && /^\d+$/.test(String(rawSchemeCode).trim())
    ? String(rawSchemeCode).trim()
    : null;
  const rawExchange = holding.exchange ?? raw.exchange;
  const exchange = typeof rawExchange === "string" && rawExchange.trim()
    ? rawExchange.trim().toUpperCase()
    : null;
  return { isin, ticker, schemeCode, exchange };
}

/**
 * Adapts the LRS page's strictly scoped public-price resolution to historical
 * valuation. The finders retain their account/alias, classifier, ambiguity,
 * and exact-provenance checks. This adapter additionally checks tenant
 * provenance and only fills missing identifiers; statement identifiers always
 * win, including identifiers present only in rawRowJson.
 */
export function enrichLrsHoldingIdentity(
  tenantId: string,
  portfolio: GainsPortfolio,
  holding: GainsHolding,
  mappings: Map<string, InstrumentIdentityResolution>,
  siblingHoldings: GainsHolding[],
): GainsHolding {
  if (portfolio.type !== "FOREIGN_STOCKS") return holding;
  const mapping = findInternationalFundMapping(portfolio, holding, mappings, siblingHoldings)
    || findListedSecurityMapping(portfolio, holding, mappings, siblingHoldings);
  if (!mapping || mapping.tenantId !== tenantId) return holding;

  const source = rawExactFields(holding);
  return {
    ...holding,
    isin: source.isin || mapping.isin || null,
    ticker: source.ticker || mapping.ticker || null,
    schemeCode: source.schemeCode || mapping.schemeCode || null,
    exchange: source.exchange || mapping.exchange || null,
    // Resolved LRS tickers are already exact provider symbols. Without an
    // explicit foreign market, historical valuation would otherwise treat a
    // bare Yahoo symbol as Indian and append .NS/.BO.
    market: holding.market || portfolio.market || "global",
  };
}
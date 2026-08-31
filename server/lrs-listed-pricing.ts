import type { InstrumentIdentityResolution } from "@shared/schema";
import { normalizedInstrumentAlias } from "./instrument-identity";
import { isInternationalFundPortfolioName, isInternationalFundPriceDateFresh } from "./lrs-fund-pricing";
import { classifyLrsRow } from "./lrs-row-classifier";

export type ListedSecurityType = "ORDINARY_SHARE" | "ADR" | "ETF";

type PortfolioLike = { id: string; name?: string | null; currency?: string | null };
type HoldingLike = {
  id?: string | null;
  companyName?: string | null;
  currency?: string | null;
  isin?: string | null;
  accountId?: string | null;
  rawRowJson?: unknown;
};
type QuoteLike = { price: number; currency: string | null; marketDate?: string | null };

export function mergeDatedQuoteMaps<T extends QuoteLike>(
  persisted: Record<string, T>,
  confirmed: Record<string, T>,
): Record<string, T> {
  const merged = { ...persisted };
  for (const [symbol, candidate] of Object.entries(confirmed)) {
    const current = merged[symbol];
    const candidateDate = candidate.marketDate ? Date.parse(candidate.marketDate) : Number.NEGATIVE_INFINITY;
    const currentDate = current?.marketDate ? Date.parse(current.marketDate) : Number.NEGATIVE_INFINITY;
    if (!current || candidateDate >= currentDate) merged[symbol] = candidate;
  }
  return merged;
}

export function exactListedHoldingIsin(holding: HoldingLike): string | null {
  const raw = holding.rawRowJson && typeof holding.rawRowJson === "object"
    ? holding.rawRowJson as Record<string, unknown>
    : {};
  const value = holding.isin ?? raw.isin ?? raw.ISIN;
  const isin = typeof value === "string" ? value.trim().toUpperCase() : "";
  return /^[A-Z]{2}[A-Z0-9]{10}$/.test(isin) ? isin : null;
}

export function listedSecurityMappingScope(portfolio: PortfolioLike, holding: HoldingLike): string {
  const isin = exactListedHoldingIsin(holding);
  if (isin) return `${portfolio.id}:listed:isin:${isin}`;
  const alias = normalizedInstrumentAlias(holding.companyName || "");
  const account = normalizedInstrumentAlias(holding.accountId || "");
  const currency = (holding.currency || portfolio.currency || "INR").toUpperCase();
  return account
    ? `${portfolio.id}:listed:account:${account}:alias:${alias}:${currency}`
    : `${portfolio.id}:listed:alias:${alias}:${currency}`;
}

export function normalizeListedYahooSymbol(symbol: string, exchange: string): string {
  const normalized = symbol.trim().toUpperCase().replace(/\s+/g, "");
  const normalizedExchange = exchange.trim().toUpperCase();
  if (["SGX", "SES", "SINGAPORE"].includes(normalizedExchange) && !normalized.endsWith(".SI")) {
    return `${normalized}.SI`;
  }
  if (["LSE", "LONDON", "LONDONSTOCKEXCHANGE"].includes(normalizedExchange) && !normalized.endsWith(".L")) {
    return `${normalized}.L`;
  }
  return normalized;
}

export function canonicalListedExchange(exchange: string, symbol: string): string {
  const value = exchange.trim().toUpperCase();
  if (symbol.toUpperCase().endsWith(".SI") || ["SGX", "SES", "SINGAPORE"].includes(value)) return "SGX";
  if (symbol.toUpperCase().endsWith(".L") || ["LSE", "LONDON", "LONDON STOCK EXCHANGE"].includes(value)) return "LSE";
  if (["NMS", "NGM", "NCM", "NASDAQ", "NASDAQGS", "NASDAQGM", "NASDAQCM"].includes(value) || value.includes("NASDAQ")) {
    return "NASDAQ";
  }
  if (["NYQ", "NYSE"].includes(value) || value.includes("NEW YORK") || value.includes("NYSE")) return "NYSE";
  return value;
}

export function isAllowedListedExchange(exchange: string): boolean {
  return ["NASDAQ", "NYSE", "SGX", "LSE"].includes(exchange);
}

export function findListedSecurityMapping(
  portfolio: PortfolioLike,
  holding: HoldingLike,
  mappings: Map<string, InstrumentIdentityResolution>,
  siblingHoldings: HoldingLike[] = [holding],
): InstrumentIdentityResolution | null {
  if (isInternationalFundPortfolioName(portfolio.name)) return null;
  const classification = classifyLrsRow(holding);
  if (classification.kind === "NON_PRICEABLE" || classification.kind === "INTERNATIONAL_FUND") return null;
  const sourceCurrency = (holding.currency || portfolio.currency || "INR").toUpperCase();
  const hasExactIdentity = !!exactListedHoldingIsin(holding)
    || !!normalizedInstrumentAlias(holding.accountId || "");
  const scope = listedSecurityMappingScope(portfolio, holding);
  const sourceKey = [
    "FOREIGN_STOCKS",
    scope,
    normalizedInstrumentAlias(holding.companyName || ""),
    sourceCurrency,
  ].join("\u0000");
  const preliminary = mappings.get(sourceKey);
  const preliminaryMetadata = preliminary?.evidenceMetadata as Record<string, unknown> | null;
  const exactPublicMapping = preliminary?.resolutionSource === "AUTO_EXACT"
    && preliminaryMetadata?.exactPublicEvidence === true;
  if (!hasExactIdentity && !exactPublicMapping) {
    const matches = siblingHoldings.filter((candidate) =>
      !exactListedHoldingIsin(candidate)
      && !normalizedInstrumentAlias(candidate.accountId || "")
      && listedSecurityMappingScope(portfolio, candidate) === scope);
    if (matches.length !== 1) return null;
  }
  const mapping = preliminary
    || (hasExactIdentity
      ? Array.from(mappings.values()).filter((candidate) =>
          candidate.assetClass === "FOREIGN_STOCKS"
          && candidate.sourceScope === scope
          && candidate.currency === sourceCurrency
          && (candidate.evidenceMetadata as Record<string, unknown> | null)?.instrumentKind === "LISTED_SECURITY")
        .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())[0]
      : null);
  const metadata = mapping?.evidenceMetadata as Record<string, unknown> | null;
  if (mapping?.resolutionSource === "AUTO_EXACT" && classification.kind !== "LISTED_SECURITY") return null;
  if (
    !mapping
    || mapping.status !== "CONFIRMED"
    || (mapping.resolutionSource !== "USER_CONFIRMED"
      && !(mapping.resolutionSource === "AUTO_EXACT" && metadata?.exactPublicEvidence === true))
    || metadata?.instrumentKind !== "LISTED_SECURITY"
    || metadata?.provider !== "YAHOO"
    || !["ORDINARY_SHARE", "ADR", "ETF"].includes(String(metadata?.securityType || ""))
    || !/^[A-Z]{3}$/.test(String(metadata?.nativeCurrency || ""))
    || !mapping.ticker
    || !mapping.exchange
  ) return null;
  return mapping;
}

export function computeListedSecurityLivePrice(
  mapping: InstrumentIdentityResolution,
  quote: QuoteLike | undefined,
  conversionRate: number,
  options: { now?: number; maxAgeMs?: number } = {},
): { nativePrice: number; convertedPrice: number; nativeCurrency: string; priceDate: string | null } | null {
  const metadata = mapping.evidenceMetadata as Record<string, unknown>;
  const nativeCurrency = String(metadata.nativeCurrency || "").toUpperCase();
  if (
    !quote
    || !Number.isFinite(quote.price)
    || quote.price <= 0
    || quote.currency !== nativeCurrency
    || !isInternationalFundPriceDateFresh(quote.marketDate, options)
    || !Number.isFinite(conversionRate)
    || conversionRate <= 0
  ) return null;
  return {
    nativePrice: quote.price,
    convertedPrice: quote.price * conversionRate,
    nativeCurrency,
    priceDate: quote.marketDate || null,
  };
}
import type { InstrumentIdentityResolution } from "@shared/schema";
import { normalizedInstrumentAlias } from "./instrument-identity";
import { classifyLrsRow } from "./lrs-row-classifier";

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

export function isInternationalFundPortfolioName(name: string | null | undefined): boolean {
  return /\bMUTUAL\s*FUNDS?\b/i.test(name || "");
}

export function requiredInternationalFundFxSymbols(
  nativeCurrency: string,
  statementCurrency: string,
  portfolioCurrency: string,
): string[] {
  return Array.from(new Set([nativeCurrency, statementCurrency, portfolioCurrency]
    .map((currency) => currency.toUpperCase())
    .filter((currency) => currency !== "INR")
    .map((currency) => `${currency}INR=X`)));
}

function exactHoldingIsin(holding: HoldingLike): string | null {
  const raw = holding.rawRowJson && typeof holding.rawRowJson === "object"
    ? holding.rawRowJson as Record<string, unknown>
    : {};
  const value = holding.isin ?? raw.isin ?? raw.ISIN;
  const isin = typeof value === "string" ? value.trim().toUpperCase() : "";
  return /^[A-Z]{2}[A-Z0-9]{10}$/.test(isin) ? isin : null;
}

export function internationalFundMappingScope(
  portfolio: PortfolioLike,
  holding: HoldingLike,
): string {
  const isin = exactHoldingIsin(holding);
  if (isin) return `${portfolio.id}:isin:${isin}`;
  const alias = normalizedInstrumentAlias(holding.companyName || "");
  const account = normalizedInstrumentAlias(holding.accountId || "");
  const currency = (holding.currency || portfolio.currency || "INR").toUpperCase();
  return account
    ? `${portfolio.id}:account:${account}:alias:${alias}:${currency}`
    : `${portfolio.id}:alias:${alias}:${currency}`;
}

export function findInternationalFundMapping(
  portfolio: PortfolioLike,
  holding: HoldingLike,
  mappings: Map<string, InstrumentIdentityResolution>,
  siblingHoldings: HoldingLike[] = [holding],
): InstrumentIdentityResolution | null {
  const sourceCurrency = (holding.currency || portfolio.currency || "INR").toUpperCase();
  if (!isInternationalFundPortfolioName(portfolio.name)) return null;
  const classification = classifyLrsRow(holding);
  if (classification.kind === "NON_PRICEABLE" || classification.kind === "LISTED_SECURITY") return null;
  const hasExactIdentity = !!exactHoldingIsin(holding) || !!normalizedInstrumentAlias(holding.accountId || "");
  const scope = internationalFundMappingScope(portfolio, holding);
  const stableKey = [
    "FOREIGN_STOCKS",
    scope,
    normalizedInstrumentAlias(holding.companyName || ""),
    sourceCurrency,
  ].join("\u0000");
  const preliminary = mappings.get(stableKey);
  const preliminaryMetadata = preliminary?.evidenceMetadata as Record<string, unknown> | null;
  const exactPublicMapping = preliminary?.resolutionSource === "AUTO_EXACT"
    && preliminaryMetadata?.exactPublicEvidence === true;
  if (!hasExactIdentity && !exactPublicMapping) {
    const matchingIdentifierlessRows = siblingHoldings.filter((candidate) =>
      !exactHoldingIsin(candidate)
      && !normalizedInstrumentAlias(candidate.accountId || "")
      && internationalFundMappingScope(portfolio, candidate) === scope
    );
    if (matchingIdentifierlessRows.length !== 1) return null;
  }
  const mapping = preliminary
    || (exactHoldingIsin(holding)
      ? Array.from(mappings.values()).find((candidate) =>
          candidate.assetClass === "FOREIGN_STOCKS"
          && candidate.sourceScope === internationalFundMappingScope(portfolio, holding)
          && candidate.currency === sourceCurrency)
      : null);
  const metadata = mapping?.evidenceMetadata as Record<string, unknown> | null;
  if (mapping?.resolutionSource === "AUTO_EXACT" && classification.kind !== "INTERNATIONAL_FUND") return null;
  if (
    !mapping
    || mapping.status !== "CONFIRMED"
    || (mapping.resolutionSource !== "USER_CONFIRMED"
      && !(mapping.resolutionSource === "AUTO_EXACT" && metadata?.exactPublicEvidence === true))
    || metadata?.instrumentKind !== "INTERNATIONAL_FUND"
    || !["YAHOO", "FT_FUNDS"].includes(String(metadata?.provider || ""))
    || !mapping.ticker
    || !/^[A-Z]{3}$/.test(String(metadata.nativeCurrency || ""))
  ) return null;
  return mapping;
}

export function isInternationalFundPriceDateFresh(
  marketDate: string | null | undefined,
  options: { now?: number; maxAgeMs?: number; maxFutureMs?: number } = {},
): boolean {
  if (!marketDate) return false;
  const dateMs = /^\d{4}-\d{2}-\d{2}$/.test(marketDate)
    ? Date.parse(`${marketDate}T23:59:59.999Z`)
    : Date.parse(marketDate);
  const now = options.now ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? 4 * 24 * 60 * 60 * 1000;
  const maxFutureMs = options.maxFutureMs ?? 36 * 60 * 60 * 1000;
  return Number.isFinite(dateMs)
    && now - dateMs <= maxAgeMs
    && dateMs - now <= maxFutureMs;
}

export function computeInternationalFundLivePrice(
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
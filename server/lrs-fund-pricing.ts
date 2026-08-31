import type { InstrumentIdentityResolution } from "@shared/schema";
import { normalizedInstrumentAlias } from "./instrument-identity";

type PortfolioLike = { id: string; name?: string | null; currency?: string | null };
type HoldingLike = { companyName?: string | null; currency?: string | null };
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

export function findInternationalFundMapping(
  portfolio: PortfolioLike,
  holding: HoldingLike,
  mappings: Map<string, InstrumentIdentityResolution>,
): InstrumentIdentityResolution | null {
  const sourceCurrency = (holding.currency || portfolio.currency || "INR").toUpperCase();
  if (!isInternationalFundPortfolioName(portfolio.name)) return null;
  const key = [
    "FOREIGN_STOCKS",
    portfolio.id,
    normalizedInstrumentAlias(holding.companyName || ""),
    sourceCurrency,
  ].join("\u0000");
  const mapping = mappings.get(key);
  const metadata = mapping?.evidenceMetadata as Record<string, unknown> | null;
  if (
    !mapping
    || mapping.status !== "CONFIRMED"
    || mapping.resolutionSource !== "USER_CONFIRMED"
    || metadata?.instrumentKind !== "INTERNATIONAL_FUND"
    || metadata?.provider !== "YAHOO"
    || !mapping.ticker
    || !/^[A-Z]{3}$/.test(String(metadata.nativeCurrency || ""))
  ) return null;
  return mapping;
}

export function computeInternationalFundLivePrice(
  mapping: InstrumentIdentityResolution,
  quote: QuoteLike | undefined,
  conversionRate: number,
  options: { now?: number; maxAgeMs?: number } = {},
): { nativePrice: number; convertedPrice: number; nativeCurrency: string; priceDate: string | null } | null {
  const metadata = mapping.evidenceMetadata as Record<string, unknown>;
  const nativeCurrency = String(metadata.nativeCurrency || "").toUpperCase();
  const priceDateMs = quote?.marketDate ? Date.parse(quote.marketDate) : Number.NaN;
  const now = options.now ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? 4 * 24 * 60 * 60 * 1000;
  if (
    !quote
    || !Number.isFinite(quote.price)
    || quote.price <= 0
    || quote.currency !== nativeCurrency
    || !Number.isFinite(priceDateMs)
    || now - priceDateMs > maxAgeMs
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
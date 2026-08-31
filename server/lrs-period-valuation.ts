import type { InstrumentIdentityResolution } from "@shared/schema";
import type { GainsHolding, GainsPortfolio } from "./historical-gains-valuation";
import { findInternationalFundMapping } from "./lrs-fund-pricing";
import { findListedSecurityMapping } from "./lrs-listed-pricing";

const resolvedLrsMapping = Symbol("resolvedLrsMapping");

type ResolvedLrsHolding = GainsHolding & {
  [resolvedLrsMapping]?: InstrumentIdentityResolution;
};

export function resolveLrsHoldingForPeriod(
  portfolio: GainsPortfolio,
  holding: GainsHolding,
  mappings: Map<string, InstrumentIdentityResolution>,
  siblingHoldings: GainsHolding[],
): GainsHolding {
  const mapping = findInternationalFundMapping(portfolio, holding, mappings, siblingHoldings)
    || findListedSecurityMapping(portfolio, holding, mappings, siblingHoldings);
  if (!mapping) return holding;
  const resolved: ResolvedLrsHolding = {
    ...holding,
    isin: holding.isin || mapping.isin,
    ticker: holding.ticker || mapping.ticker,
    schemeCode: holding.schemeCode || mapping.schemeCode,
    exchange: holding.exchange || mapping.exchange,
    [resolvedLrsMapping]: mapping,
  };
  return resolved;
}

export function periodLrsMapping(
  holding: GainsHolding,
): InstrumentIdentityResolution | null {
  return (holding as ResolvedLrsHolding)[resolvedLrsMapping] || null;
}
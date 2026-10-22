import { expectedQuoteDate, quoteDate, type DailyQuote } from "./daily-quote";
import type { DatedFxResult } from "./dated-fx";
import { resolveInvestmentCurrency } from "@shared/investment-currency";
import { assetDateToIso } from "@shared/asset-date";
import { buildValuationMark, type ValuationFxMark, type ValuationMark } from "@shared/valuation-mark";
import { verifiedQuoteIdentityCorrection } from "./live-quote-symbol";

export type LiveHoldingValuation = Record<string, unknown> & {
  fxRateToInr: number | null;
  fxRateDate: string | null;
  fxRateSource: string | null;
  investmentCurrency: string | null;
  nativeMarketPrice: number | null;
  nativeCurrentValue: number | null;
  currentValueInr: number | null;
  valuation: ValuationMark;
  livePricingUnavailableReason?: string;
};

const rounded = (value: number) => Math.round(value * 100) / 100;
const finiteNumber = (value: unknown): number | null => {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

export type ValueLiveHoldingOptions = {
  /** Security symbol used to determine the market's expected closing date. */
  quoteSymbol?: string;
  /** Injectable clock for deterministic freshness metadata. */
  now?: Date;
};

function latestEvidenceDate(holding: Record<string, any>): string | null {
  const raw = holding.rawRowJson && typeof holding.rawRowJson === "object"
    ? holding.rawRowJson as Record<string, unknown>
    : {};
  return [
    holding.asOfDate,
    holding.valuationDate,
    raw.asOfDate,
    raw.valuationDate,
    raw["Valuation Date"],
    raw["valuation date"],
  ]
    .map((value) => assetDateToIso(typeof value === "string" ? value : null))
    .filter((value): value is string => !!value)
    .sort()
    .at(-1) ?? null;
}

function observedQuoteDate(
  quote: DailyQuote | null | undefined,
  quoteSymbol?: string,
): string | null {
  if (!quote?.observedAt) return null;
  // Date-only observations already carry the provider's session date.  Do
  // not reinterpret them in a local market timezone.
  if (/^\d{4}-\d{2}-\d{2}$/.test(quote.observedAt)) return assetDateToIso(quote.observedAt);
  return quoteSymbol ? quoteDate(quote, quoteSymbol) : assetDateToIso(quote.observedAt);
}

function fxMark(
  currency: string,
  fx: DatedFxResult | null | undefined,
  quoteDateValue: string | null,
  expectedQuoteDateValue: string | null,
): ValuationFxMark | undefined {
  if (currency === "INR") {
    return {
      // INR needs no independently dated FX observation. Tie its identity
      // rate to the actual close, not a calendar date that may have advanced
      // in IST while the UTC date-only validator is still on the prior day.
      asOfDate: quoteDateValue,
      status: "current",
      source: "Indian rupee (identity rate)",
    };
  }
  return {
    asOfDate: fx?.date ?? null,
    status: fx?.status === "available" ? (
      fx.date && (expectedQuoteDateValue || quoteDateValue || fx.requestedDate)
        && fx.date >= (expectedQuoteDateValue || quoteDateValue || fx.requestedDate)
        ? "current"
        : "stale"
    ) : "unavailable",
    source: fx?.source ?? null,
  };
}

function statementSource(holding: Record<string, any>): "statement" | "manual" {
  const raw = holding.rawRowJson && typeof holding.rawRowJson === "object"
    ? holding.rawRowJson as Record<string, unknown>
    : {};
  return holding.valuationSource === "manual"
    || holding.source === "manual"
    || holding.sourceKind === "manual"
    || raw.sourceKind === "manual"
    ? "manual"
    : "statement";
}

/**
 * Applies one verified close and one dated INR rate without ever touching
 * purchase/acquisition basis. DBS rows whose stored columns are INR-wrapped
 * are re-expressed in INR; ordinary foreign rows remain native and expose a
 * separate currentValueInr.
 */
export function valueLiveHolding(
  holding: Record<string, any>,
  portfolio: Record<string, any> | null | undefined,
  quote: DailyQuote | null | undefined,
  fx: DatedFxResult | null | undefined,
  options: ValueLiveHoldingOptions = {},
): LiveHoldingValuation {
  const now = options.now ?? new Date();
  const quoteSymbol = options.quoteSymbol;
  const expectedDate = quoteSymbol ? expectedQuoteDate(quoteSymbol, now) : null;
  const investmentCurrency = resolveInvestmentCurrency(holding, portfolio);
  const storedCurrency = String(holding.currency || portfolio?.currency || "").trim().toUpperCase();
  const wrappedInr = storedCurrency === "INR" && investmentCurrency !== null && investmentCurrency !== "INR";
  const unsupportedWrapper = investmentCurrency !== null
    && storedCurrency !== "" && storedCurrency !== "INR" && storedCurrency !== investmentCurrency;
  const storedCurrentValue = finiteNumber(holding.currentValue);
  const storedInrValue = storedCurrency === "INR" ? storedCurrentValue : null;
  const fxCurrency = String(fx?.currency || "").trim().toUpperCase();
  const fxDateMs = fx?.date ? Date.parse(`${fx.date}T00:00:00.000Z`) : NaN;
  const fxNotFuture = !fx?.date || (!Number.isFinite(now.getTime()) || fxDateMs <= now.getTime());
  const verifiedFx = investmentCurrency !== null && fx?.status === "available"
    && fxCurrency === investmentCurrency && fx.rateToInr != null
    && Number.isFinite(fx.rateToInr) && fx.rateToInr > 0 && fxNotFuture;
  const rateToInr = investmentCurrency === "INR" ? 1 : verifiedFx ? fx!.rateToInr! : null;
  // One calculation for every currency. The caller supplies the dated rate;
  // portfolio/reporting currency never participates in this multiplication.
  const toInr = (nativeValue: number | null): number | null =>
    nativeValue == null || rateToInr == null ? null : rounded(nativeValue * rateToInr);
  const fallbackCurrentValueInr = storedInrValue
    ?? (storedCurrency === investmentCurrency && !unsupportedWrapper
      ? toInr(storedCurrentValue)
      : null);
  const sourceDate = latestEvidenceDate(holding);
  const baseCurrency = investmentCurrency || storedCurrency || "INR";
  const baseValuation = buildValuationMark({
    value: storedCurrentValue,
    currency: baseCurrency,
    asOfDate: sourceDate,
    source: statementSource(holding),
    expectedDate,
    reason: null,
  }, now);
  const base = {
    ...holding,
    pricingIdentityCorrection: null,
    statementCurrentValue: storedCurrentValue,
    fxRateToInr: rateToInr,
    fxRateDate: investmentCurrency === "INR"
      ? fx?.requestedDate ?? null
      : verifiedFx ? fx!.date : null,
    fxRateSource: investmentCurrency === "INR"
      ? "Indian rupee (identity rate)"
      : verifiedFx ? fx!.source : null,
    investmentCurrency,
    nativeMarketPrice: null,
    nativeCurrentValue: null,
    currentValueInr: fallbackCurrentValueInr,
    valuation: baseValuation,
  };
  if (!investmentCurrency) {
    return { ...base, livePricingUnavailableReason: "Native investment currency is unavailable" };
  }
  if (unsupportedWrapper) {
    return {
      ...base,
      currentValueInr: null,
      livePricingUnavailableReason:
        `Stored currency ${storedCurrency} is not a supported INR wrapper for native ${investmentCurrency}`,
    };
  }
  if (!quote || !Number.isFinite(quote.price) || quote.price <= 0) {
    return { ...base, livePricingUnavailableReason: "Verified daily market quote is unavailable" };
  }
  const quoteCurrency = String(quote.currency || "").trim().toUpperCase();
  if (quoteCurrency !== investmentCurrency) {
    return {
      ...base,
      livePricingUnavailableReason:
        `Quote currency ${quoteCurrency || "unknown"} does not match native investment currency ${investmentCurrency}`,
    };
  }
  const quoteAsOfDate = observedQuoteDate(quote, quoteSymbol);
  if (!quoteAsOfDate && quote.observedAt != null) {
    return {
      ...base,
      livePricingUnavailableReason: "Verified daily market quote has no trustworthy observation date",
    };
  }
  const quoteAsOfMs = quoteAsOfDate ? Date.parse(`${quoteAsOfDate}T00:00:00.000Z`) : NaN;
  if (quoteAsOfDate && (!Number.isFinite(quoteAsOfMs) || quoteAsOfMs > now.getTime())) {
    return {
      ...base,
      livePricingUnavailableReason: "Verified daily market quote is dated in the future",
    };
  }
  // A persisted close is an overlay, not a correction to newer statement
  // evidence.  Keep the statement number visible until a close at least as
  // new as that evidence is available.
  if (sourceDate && (!quoteAsOfDate || quoteAsOfDate < sourceDate)) {
    return {
      ...base,
      livePricingUnavailableReason: "Verified daily market quote is older than the dated statement value",
    };
  }
  const quantity = finiteNumber(holding.quantity);
  if (quantity == null || quantity < 0) {
    return { ...base, livePricingUnavailableReason: "Holding quantity is invalid" };
  }
  const nativeMarketPrice = quote.price;
  const pricingIdentityCorrection = verifiedQuoteIdentityCorrection(holding, quoteSymbol);
  const nativeCurrentValue = nativeMarketPrice * quantity;
  const currentValueInr = toInr(nativeCurrentValue);
  const liveValuation = buildValuationMark({
    value: nativeCurrentValue,
    currency: investmentCurrency,
    asOfDate: quoteAsOfDate,
    source: "market-close",
    expectedDate,
    reason: currentValueInr == null && investmentCurrency !== "INR"
      ? "Daily exchange-rate valuation is unavailable"
      : null,
    fx: fxMark(investmentCurrency, fx, quoteAsOfDate, expectedDate),
  }, now);
  if (currentValueInr == null) {
    return {
      ...base,
      ...(wrappedInr ? {} : { marketPrice: nativeMarketPrice, currentValue: nativeCurrentValue }),
      nativeMarketPrice,
      nativeCurrentValue,
      currentValueInr: wrappedInr ? storedInrValue : null,
      valuation: liveValuation,
      livePricingUnavailableReason: `Daily ${investmentCurrency}/INR rate is unavailable`,
    };
  }
  return {
    ...base,
    // Compatibility for existing INR display columns only; never an FX input.
    ...(wrappedInr
      ? { marketPrice: toInr(nativeMarketPrice), currentValue: currentValueInr }
      : { marketPrice: nativeMarketPrice, currentValue: nativeCurrentValue }),
    nativeMarketPrice,
    pricingIdentityCorrection,
    nativeCurrentValue,
    currentValueInr,
    valuation: liveValuation,
  };
}

export type HoldingInrProjection = {
  valuationComplete: boolean;
  knownValueInr: number;
  totalValueInr: number | null;
  residualValueInr: number;
};

export function aggregateHoldingInrProjection(input: {
  holdings: Array<Record<string, any>>;
  snapshotValue?: unknown;
  snapshotCurrency?: unknown;
  snapshotFxRate?: number | null;
  partial?: boolean;
}): HoldingInrProjection {
  const snapshotValue = finiteNumber(input.snapshotValue);
  const snapshotCurrency = String(input.snapshotCurrency || "INR").trim().toUpperCase();
  const snapshotFxRate = snapshotCurrency === "INR" ? 1 : finiteNumber(input.snapshotFxRate);
  if (input.holdings.length === 0) {
    const known = snapshotValue != null && snapshotFxRate != null
      ? rounded(snapshotValue * snapshotFxRate)
      : 0;
    const complete = snapshotValue != null && snapshotFxRate != null;
    return {
      valuationComplete: complete,
      knownValueInr: known,
      totalValueInr: complete ? known : null,
      residualValueInr: known,
    };
  }

  const projected = input.holdings.map(holding => finiteNumber(holding.currentValueInr));
  let knownValueInr = rounded(projected.reduce<number>(
    (sum, value) => sum + (value ?? 0), 0,
  ));
  let residualValueInr = 0;
  const allComparableToHeader = input.holdings.every((holding) =>
    String(holding.currency || snapshotCurrency).trim().toUpperCase() === snapshotCurrency);
  if (!input.partial && allComparableToHeader && snapshotValue != null && snapshotFxRate != null) {
    const storedRows = input.holdings.map(holding =>
      finiteNumber(Object.prototype.hasOwnProperty.call(holding, "statementCurrentValue")
        ? holding.statementCurrentValue : holding.currentValue));
    if (storedRows.every((value) => value != null)) {
      const storedSum = storedRows.reduce<number>((sum, value) => sum + (value ?? 0), 0);
      residualValueInr = rounded((snapshotValue - storedSum) * snapshotFxRate);
      knownValueInr = rounded(knownValueInr + residualValueInr);
    }
  }
  const valuationComplete = projected.every((value) => value != null);
  return {
    valuationComplete,
    knownValueInr,
    totalValueInr: valuationComplete ? knownValueInr : null,
    residualValueInr,
  };
}
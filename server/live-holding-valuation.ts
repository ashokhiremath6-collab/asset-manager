import type { DailyQuote } from "./daily-quote";
import type { DatedFxResult } from "./dated-fx";
import { resolveInvestmentCurrency } from "@shared/investment-currency";

export type LiveHoldingValuation = Record<string, unknown> & {
  fxRateToInr: number | null;
  fxRateDate: string | null;
  fxRateSource: string | null;
  investmentCurrency: string | null;
  nativeMarketPrice: number | null;
  nativeCurrentValue: number | null;
  currentValueInr: number | null;
  livePricingUnavailableReason?: string;
};

const rounded = (value: number) => Math.round(value * 100) / 100;
const finiteNumber = (value: unknown): number | null => {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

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
): LiveHoldingValuation {
  const investmentCurrency = resolveInvestmentCurrency(holding, portfolio);
  const storedCurrency = String(holding.currency || portfolio?.currency || "").trim().toUpperCase();
  const wrappedInr = storedCurrency === "INR" && investmentCurrency !== null && investmentCurrency !== "INR";
  const unsupportedWrapper = investmentCurrency !== null
    && storedCurrency !== "" && storedCurrency !== "INR" && storedCurrency !== investmentCurrency;
  const storedCurrentValue = finiteNumber(holding.currentValue);
  const storedInrValue = storedCurrency === "INR" ? storedCurrentValue : null;
  const verifiedFx = investmentCurrency !== null && fx?.status === "available"
    && fx.currency === investmentCurrency && fx.rateToInr != null
    && Number.isFinite(fx.rateToInr) && fx.rateToInr > 0;
  const rateToInr = investmentCurrency === "INR" ? 1 : verifiedFx ? fx!.rateToInr! : null;
  // One calculation for every currency. The caller supplies the dated rate;
  // portfolio/reporting currency never participates in this multiplication.
  const toInr = (nativeValue: number | null): number | null =>
    nativeValue == null || rateToInr == null ? null : rounded(nativeValue * rateToInr);
  const fallbackCurrentValueInr = storedInrValue
    ?? (storedCurrency === investmentCurrency && !unsupportedWrapper
      ? toInr(storedCurrentValue)
      : null);
  const base = {
    ...holding,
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
  const quantity = finiteNumber(holding.quantity);
  if (quantity == null || quantity < 0) {
    return { ...base, livePricingUnavailableReason: "Holding quantity is invalid" };
  }
  const nativeMarketPrice = quote.price;
  const nativeCurrentValue = nativeMarketPrice * quantity;
  const currentValueInr = toInr(nativeCurrentValue);
  if (currentValueInr == null) {
    return {
      ...base,
      ...(wrappedInr ? {} : { marketPrice: nativeMarketPrice, currentValue: nativeCurrentValue }),
      nativeMarketPrice,
      nativeCurrentValue,
      currentValueInr: wrappedInr ? storedInrValue : null,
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
    nativeCurrentValue,
    currentValueInr,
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
      finiteNumber(holding.statementCurrentValue ?? holding.currentValue));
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
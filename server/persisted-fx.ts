import { quoteDate, type DailyQuote } from "./daily-quote";
import type { DatedFxResult } from "./dated-fx";
import { buildValuationMark } from "@shared/valuation-mark";

function trustworthyDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const date = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
    ? date
    : null;
}

export function resolvePersistedFxQuote(
  currency: string,
  requestedDate: string,
  quote: DailyQuote | null | undefined,
): DatedFxResult {
  const sourceCurrency = currency.trim().toUpperCase();
  const symbol = `${sourceCurrency}INR=X`;
  if (sourceCurrency === "INR") {
    const valuation = buildValuationMark({
      value: 1,
      currency: "INR",
      asOfDate: trustworthyDate(requestedDate),
      source: "market-close",
      expectedDate: trustworthyDate(requestedDate),
      reason: null,
    });
    return {
      status: "available", currency: "INR", rateToInr: 1,
      requestedDate, date: trustworthyDate(requestedDate), source: "Indian rupee (identity rate)",
      valuation,
    };
  }
  const observedDate = quoteDate(quote || undefined, symbol);
  const requestedTime = Date.parse(`${requestedDate}T00:00:00.000Z`);
  const observedTime = observedDate ? Date.parse(`${observedDate}T00:00:00.000Z`) : NaN;
  const ageDays = (requestedTime - observedTime) / 86_400_000;
  const valid = quote != null
    && Number.isFinite(quote.price) && quote.price > 0
    && String(quote.currency || "").trim().toUpperCase() === "INR"
    && observedDate != null
    && Number.isFinite(requestedTime)
    && ageDays >= 0 && ageDays <= 7;
  if (valid) {
    const valuation = buildValuationMark({
      value: quote.price,
      currency: sourceCurrency,
      asOfDate: observedDate,
      source: "market-close",
      expectedDate: trustworthyDate(requestedDate),
      reason: null,
    });
    return {
      status: "available", currency: sourceCurrency, rateToInr: quote.price,
      requestedDate, date: observedDate,
      source: `Persisted EOD ${quote.source || "market"} ${symbol} close`,
      valuation,
    };
  }
  const message = observedDate == null
    ? `Persisted ${symbol} quote has no trustworthy observation date`
    : `No verified ${symbol} close is available within 7 days of ${requestedDate}`;
  return {
    status: "unavailable", currency: sourceCurrency, rateToInr: null,
    requestedDate, date: null, source: `Persisted EOD ${symbol} close`,
    message,
    valuation: buildValuationMark({
      value: null,
      currency: sourceCurrency,
      asOfDate: observedDate,
      source: "market-close",
      expectedDate: trustworthyDate(requestedDate),
      reason: message,
    }),
  };
}
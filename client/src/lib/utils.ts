import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export type CurrencyCode = "INR" | "USD" | "EUR" | "GBP" | "SGD";

export function formatCurrency(value: number | null | undefined, currency: string = "INR"): string {
  if (value === null || value === undefined) return "---";
  if (currency === "INR") {
    if (Math.abs(value) >= 10000000) return `₹${(value / 10000000).toFixed(2)} Cr`;
    if (Math.abs(value) >= 100000) return `₹${(value / 100000).toFixed(2)} L`;
    return `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
  }
  const sym = currency === "USD" ? "$" : currency === "EUR" ? "€" : currency === "SGD" ? "S$" : currency === "GBP" ? "£" : `${currency} `;
  if (Math.abs(value) >= 1e9) return `${sym}${(value / 1e9).toFixed(0)}B`;
  if (Math.abs(value) >= 1e6) return `${sym}${(value / 1e6).toFixed(0)}M`;
  if (Math.abs(value) >= 1e3) return `${sym}${(value / 1e3).toFixed(0)}K`;
  return `${sym}${value.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

export function formatCurrencyPlain(value: number | null | undefined, currency: CurrencyCode = "INR"): string {
  if (value === null || value === undefined) return "---";
  if (currency === "INR") {
    return `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
  }
  const sym = currency === "USD" ? "$" : currency === "EUR" ? "€" : currency === "SGD" ? "S$" : "£";
  return `${sym}${value.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

export function formatCurrencyExact(value: number | null | undefined, currency: string = "INR"): string {
  if (value === null || value === undefined) return "---";
  const sym = currency === "INR" ? "₹" : currency === "USD" ? "$" : currency === "EUR" ? "€" : currency === "SGD" ? "S$" : currency === "GBP" ? "£" : `${currency} `;
  const locale = currency === "INR" ? "en-IN" : "en-US";
  return `${sym}${value.toLocaleString(locale, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export function isAbbreviatedCurrency(value: number | null | undefined, currency: string = "INR"): boolean {
  if (value === null || value === undefined) return false;
  return currency === "INR" ? Math.abs(value) >= 100000 : Math.abs(value) >= 1000;
}

export function formatNumberOnly(value: number | null | undefined, currency: CurrencyCode = "INR"): string {
  if (value === null || value === undefined) return "---";
  if (currency === "INR") {
    return value.toLocaleString("en-IN", { maximumFractionDigits: 0 });
  }
  return value.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

export function formatMarketCap(value: number | null | undefined, currency: CurrencyCode = "INR"): string {
  if (!value) return "—";
  if (currency === "INR") {
    const cr = value / 1e7;
    if (cr >= 100000) return `₹${(cr / 100000).toFixed(2)}L Cr`;
    if (cr >= 1) return `₹${cr.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr`;
    return `₹${(value / 100000).toFixed(2)} L`;
  }
  const sym = currency === "USD" ? "$" : currency === "EUR" ? "€" : currency === "SGD" ? "S$" : "£";
  if (value >= 1e12) return `${sym}${(value / 1e12).toFixed(0)}T`;
  if (value >= 1e9) return `${sym}${(value / 1e9).toFixed(0)}B`;
  if (value >= 1e6) return `${sym}${(value / 1e6).toFixed(0)}M`;
  return `${sym}${value.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

export function currencySymbol(currency: CurrencyCode = "INR"): string {
  if (currency === "INR") return "₹";
  if (currency === "USD") return "$";
  if (currency === "EUR") return "€";
  if (currency === "SGD") return "S$";
  return "£";
}

export function detectCurrencyFromMarket(market?: string | null): CurrencyCode {
  if (!market) return "INR";
  const m = market.toLowerCase();
  if (m === "us" || m === "usa" || m === "united states") return "USD";
  if (m === "uk" || m === "united kingdom") return "GBP";
  if (m.includes("euro")) return "EUR";
  return "INR";
}

export function detectCurrencyFromTicker(ticker?: string | null, exchange?: string | null): CurrencyCode {
  if (!ticker) return "INR";
  if (ticker.endsWith(".NS") || ticker.endsWith(".BO")) return "INR";
  if (ticker.endsWith(".L")) return "GBP";
  if (exchange) {
    const ex = exchange.toUpperCase();
    if (ex === "NSE" || ex === "BSE") return "INR";
    if (ex === "LSE") return "GBP";
    if (ex === "US" || ex === "NYSE" || ex === "NASDAQ" || ex === "NMS" || ex === "NYQ" || ex === "NGM" || ex === "PCX" || ex === "AMEX") return "USD";
  }
  if (!ticker.includes(".")) {
    if (exchange) {
      const ex = exchange.toUpperCase();
      if (ex === "NSE" || ex === "BSE") return "INR";
    }
    return "USD";
  }
  return "USD";
}

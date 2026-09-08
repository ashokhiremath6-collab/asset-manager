export type InvestmentCurrencyHolding = {
  currency?: unknown;
  raw?: unknown;
  rawRowJson?: unknown;
};

export type InvestmentCurrencyPortfolio = {
  currency?: unknown;
};

const fallbackIsoCurrencies = new Set([
  "AED", "AUD", "BRL", "CAD", "CHF", "CNY", "DKK", "EUR", "GBP", "HKD",
  "IDR", "ILS", "INR", "JPY", "KRW", "KWD", "MYR", "NOK", "NZD", "PHP",
  "QAR", "SAR", "SEK", "SGD", "THB", "TRY", "TWD", "USD", "VND", "ZAR",
]);

function isoCurrencies(): Set<string> {
  const supportedValuesOf = (Intl as typeof Intl & {
    supportedValuesOf?: (key: string) => string[];
  }).supportedValuesOf;
  if (!supportedValuesOf) return fallbackIsoCurrencies;
  try {
    return new Set(supportedValuesOf("currency"));
  } catch {
    return fallbackIsoCurrencies;
  }
}

const validCurrencies = isoCurrencies();

export function normalizeInvestmentCurrency(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const currency = value.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(currency) && validCurrencies.has(currency) ? currency : null;
}

/**
 * Resolves the currency in which a holding's unit prices and ledger amounts
 * are expressed. Imported native-currency evidence takes precedence because
 * DBS snapshot monetary columns are deliberately persisted after INR
 * conversion.
 */
export function resolveInvestmentCurrency(
  holding: InvestmentCurrencyHolding | null | undefined,
  portfolio?: InvestmentCurrencyPortfolio | null,
): string | null {
  const rawCandidate = holding?.rawRowJson ?? holding?.raw;
  const raw = rawCandidate && typeof rawCandidate === "object"
    ? rawCandidate as Record<string, unknown>
    : null;

  for (const candidate of [raw?.nativeCurrency, raw?.investmentCurrency]) {
    const currency = normalizeInvestmentCurrency(candidate);
    if (currency) return currency;
  }

  // A generic raw currency is safe unless the metadata says that this is a
  // converted DBS row but has lost its explicit native-currency evidence.
  const isConvertedDbsRow = raw?.sourceKind === "dbs-investment-statement"
    && raw?.fxRateToInr != null;
  if (!isConvertedDbsRow) {
    const rawCurrency = normalizeInvestmentCurrency(raw?.currency);
    if (rawCurrency) return rawCurrency;
  }

  return normalizeInvestmentCurrency(holding?.currency)
    ?? normalizeInvestmentCurrency(portfolio?.currency);
}
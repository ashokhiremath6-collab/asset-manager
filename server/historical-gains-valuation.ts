import YahooFinanceDefault from "yahoo-finance2";
import { fetchNavHistory, getAmfiNavByIsin } from "./mf-data";
import { toYahooTicker } from "./financial-data";
import { db } from "./db";
import { instrumentPriceObservations } from "@shared/schema";
import type { InstrumentIdentityResolution } from "@shared/schema";
import { and, desc, eq, lte } from "drizzle-orm";
import {
  addDaysIso,
  parseSnapshotAsOf,
  selectSnapshotOnOrBefore,
  type SnapshotLike,
} from "./gains-statement";

const YahooFinance = (YahooFinanceDefault as any).default || YahooFinanceDefault;
const yahooFinance = new YahooFinance();

export interface GainsPortfolio {
  id: string;
  name: string;
  type: string;
  currency?: string | null;
  entityId?: string | null;
  market?: string | null;
}

export interface GainsSnapshot extends SnapshotLike {
  portfolioId?: string | null;
}

export interface GainsHolding {
  entityId?: string | null;
  accountId?: string | null;
  companyName: string;
  ticker?: string | null;
  isin?: string | null;
  schemeCode?: string | null;
  rawRowJson?: unknown;
  exchange?: string | null;
  market?: string | null;
  currency?: string | null;
  quantity: number;
  avgCost?: number | null;
  purchaseValue?: number | null;
  currentValue?: number | null;
}

export interface GainsPositionTransaction {
  id?: string | null;
  portfolioId?: string | null;
  tradeDate: string;
  action?: string;
  name?: string | null;
  ticker?: string | null;
  isin?: string | null;
  quantity?: number | null;
  amount?: number | null;
  charges?: number | null;
  currency?: string | null;
  entityId?: string | null;
  reversalOfTransactionId?: string | null;
  needsReview?: boolean | null;
}

export interface HistoricalHoldingValue {
  marketValue: number;
  priceDate: string;
  source: "historical_stock_close" | "historical_mf_nav";
}

export interface BoundaryCurrencyTotal {
  /** Available only when every in-scope holding in this currency was valued. */
  gain: number | null;
  cost: number | null;
  value: number | null;
  /** Informational partial totals; never use these for combined period gain. */
  partialGain: number;
  partialCost: number;
  partialValue: number;
  holdingCount: number;
  pricedCount: number;
  statementPricedCount: number;
  historicalPricedCount: number;
  unpricedCount: number;
  complete: boolean;
}

export interface BoundaryPortfolioSource {
  portfolioId: string;
  portfolioName: string;
  portfolioType: string;
  snapshotDate: string | null;
  requestedDate: string;
  pricedCount: number;
  unpricedCount: number;
  priceDateFrom: string | null;
  priceDateTo: string | null;
  status:
    | "complete"
    | "partial"
    | "missing_snapshot"
    | "no_in_scope_holdings"
    | "empty_snapshot"
    | "stale_snapshot"
    | "position_changed";
}

export interface BoundaryValuation {
  requestedDate: string;
  totals: Record<string, BoundaryCurrencyTotal>;
  sources: BoundaryPortfolioSource[];
  warnings: string[];
  complete: boolean;
}

export interface EntityScope {
  entityIds: Set<string> | null;
  includeUnassigned: boolean;
}

type MutableCurrencyTotal = Omit<BoundaryCurrencyTotal, "gain" | "cost" | "value" | "complete"> & {
  forcedIncomplete: boolean;
  authoritativeZeroCount: number;
};

const priceCache = new Map<string, HistoricalHoldingValue | null>();
const schemeCodeCache = new Map<string, string | null>();

export function expectedMarketDateOnOrBefore(boundaryDate: string): string {
  let expected = boundaryDate;
  for (let attempts = 0; attempts < 2; attempts++) {
    const day = new Date(`${expected}T12:00:00Z`).getUTCDay();
    if (day !== 0 && day !== 6) return expected;
    expected = addDaysIso(expected, -1);
  }
  return expected;
}

export function historicalObservationNeedsRefresh(
  observationDate: string,
  boundaryDate: string,
): boolean {
  return observationDate < expectedMarketDateOnOrBefore(boundaryDate);
}

async function storedUnitPrice(
  provider: "YAHOO" | "AMFI" | "FT_FUNDS",
  providerInstrumentKey: string,
  expectedCurrency: string,
  boundaryDate: string,
): Promise<HistoricalHoldingValue | null> {
  const [row] = await db.select().from(instrumentPriceObservations).where(and(
    eq(instrumentPriceObservations.provider, provider),
    eq(instrumentPriceObservations.providerInstrumentKey, providerInstrumentKey),
    eq(instrumentPriceObservations.currency, expectedCurrency),
    lte(instrumentPriceObservations.observationDate, boundaryDate),
  )).orderBy(desc(instrumentPriceObservations.observationDate)).limit(1);
  if (!row) return null;
  return {
    marketValue: Number(row.unitPrice),
    priceDate: row.observationDate,
    source: provider === "AMFI" ? "historical_mf_nav" : "historical_stock_close",
  };
}

async function storedFxRate(
  fromCurrency: string,
  toCurrency: string,
  boundaryDate: string,
): Promise<number | null> {
  const from = fromCurrency.toUpperCase();
  const to = toCurrency.toUpperCase();
  if (from === to) return 1;
  const direct = await storedUnitPrice("YAHOO", `${from}${to}=X`, to, boundaryDate).catch(() => null);
  if (direct?.marketValue && direct.marketValue > 0) return direct.marketValue;
  const inverse = await storedUnitPrice("YAHOO", `${to}${from}=X`, from, boundaryDate).catch(() => null);
  if (inverse?.marketValue && inverse.marketValue > 0) return 1 / inverse.marketValue;
  if (from !== "INR" && to !== "INR") {
    const [fromInr, toInr] = await Promise.all([
      storedFxRate(from, "INR", boundaryDate),
      storedFxRate(to, "INR", boundaryDate),
    ]);
    if (fromInr && toInr) return fromInr / toInr;
  }
  return null;
}

/**
 * Resolve only persisted FX evidence dated on or before the requested boundary.
 * This is intentionally separate from the live FX cache so historical callers
 * cannot accidentally translate an old holding with today's exchange rate.
 */
export async function historicalFxRate(
  fromCurrency: string,
  toCurrency: string,
  boundaryDate: string,
): Promise<number | null> {
  return storedFxRate(fromCurrency, toCurrency, boundaryDate);
}
async function persistAcceptedUnitPrice(input: {
  provider: "YAHOO" | "AMFI";
  providerInstrumentKey: string;
  observationDate: string;
  unitPrice: number;
  currency: string;
  evidenceMetadata: Record<string, unknown>;
}): Promise<void> {
  if (!(input.unitPrice > 0) || !/^[A-Z]{3}$/.test(input.currency)) return;
  await db.insert(instrumentPriceObservations).values({
    ...input,
    unitPrice: input.unitPrice.toFixed(6),
  }).onConflictDoNothing();
}

function inEntityScope(
  portfolio: GainsPortfolio,
  holding: GainsHolding | null,
  scope: EntityScope,
): boolean {
  if (!scope.entityIds) return true;
  const entityId = holding?.entityId || portfolio.entityId || null;
  if (entityId) return scope.entityIds.has(entityId);
  return scope.includeUnassigned;
}

function emptyMutableTotal(): MutableCurrencyTotal {
  return {
    partialGain: 0,
    partialCost: 0,
    partialValue: 0,
    holdingCount: 0,
    pricedCount: 0,
    statementPricedCount: 0,
    historicalPricedCount: 0,
    unpricedCount: 0,
    forcedIncomplete: false,
    authoritativeZeroCount: 0,
  };
}

function currencyOf(portfolio: GainsPortfolio, holding?: GainsHolding | null): string {
  return (holding?.currency || portfolio.currency || "INR").toUpperCase();
}

function costOf(holding: GainsHolding): number | null {
  if (holding.purchaseValue != null && Number.isFinite(holding.purchaseValue)) {
    return holding.purchaseValue;
  }
  if (
    holding.avgCost != null &&
    Number.isFinite(holding.avgCost) &&
    Number.isFinite(holding.quantity)
  ) {
    return holding.avgCost * holding.quantity;
  }
  return null;
}

function directTickerCandidates(holding: GainsHolding, portfolio: GainsPortfolio): string[] {
  const raw = (holding.ticker || "").trim();
  if (!raw) return [];
  const market = holding.market || portfolio.market || "";
  const exchange = (holding.exchange || "").toUpperCase();
  const upper = raw.toUpperCase();
  const candidates: string[] = [];

  if (/\.(NS|BO|L)$/i.test(upper)) {
    candidates.push(upper);
  } else if (exchange.includes("BSE") || /^\d+$/.test(upper)) {
    candidates.push(`${upper}.BO`);
  } else if ((market || "").toLowerCase() === "india" || !market) {
    candidates.push(`${upper}.NS`, `${upper}.BO`);
  } else {
    candidates.push(toYahooTicker(upper, market));
  }
  return Array.from(new Set(candidates.filter(Boolean)));
}

function quoteDateIso(value: unknown): string | null {
  const date = value instanceof Date ? value : new Date(value as any);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

export function historicalQuotePrice(value: unknown): number | null {
  if (value == null || value === "") return null;
  const price = Number(value);
  return Number.isFinite(price) && price > 0 ? price : null;
}

/**
 * Order Yahoo search hits for an ISIN lookup: NSE first, then BSE, then the
 * rest. Yahoo search is not identifier-authoritative (hits do not echo the
 * ISIN back), so for Indian ISINs (IN-prefixed) only NSE/BSE listings are
 * accepted at all — a fuzzy hit on some other exchange must never price an
 * Indian statement row. The currency guard downstream is the second check.
 */
export function pickIsinSearchSymbols(quotes: unknown[], isin?: string): string[] {
  const symbols = (Array.isArray(quotes) ? quotes : [])
    .map((quote: any) => (typeof quote?.symbol === "string" ? quote.symbol.trim().toUpperCase() : ""))
    .filter(Boolean);
  const unique = Array.from(new Set(symbols));
  const nse = unique.filter((s) => s.endsWith(".NS"));
  const bse = unique.filter((s) => s.endsWith(".BO"));
  if ((isin || "").trim().toUpperCase().startsWith("IN")) {
    return [...nse, ...bse].slice(0, 3);
  }
  const rest = unique.filter((s) => !s.endsWith(".NS") && !s.endsWith(".BO"));
  return [...nse, ...bse, ...rest].slice(0, 3);
}

/**
 * Whether a Yahoo chart's reported currency can be trusted against the
 * holding's currency. Yahoo reports minor units in mixed case ("GBp" pence,
 * "ZAc" cents) — a case-insensitive compare would match GBp to a GBP holding
 * and overvalue it 100x, so any mixed-case unit is rejected outright.
 */
export function isAcceptableQuoteCurrency(metaCurrency: unknown, expectedCurrency: string): boolean {
  if (typeof metaCurrency !== "string" || metaCurrency.length === 0) return true; // no meta reported
  if (metaCurrency !== metaCurrency.toUpperCase()) return false; // minor unit (GBp, ZAc, …)
  return metaCurrency === expectedCurrency.toUpperCase();
}

/** ISIN → Yahoo symbols. Successful lookups (even empty) are cached; errors are not. */
const isinSymbolCache = new Map<string, string[]>();

async function resolveIsinSymbols(isin: string): Promise<string[]> {
  const key = isin.toUpperCase();
  const cached = isinSymbolCache.get(key);
  if (cached) return cached;
  try {
    const result: any = await Promise.race([
      yahooFinance.search(key, { quotesCount: 6, newsCount: 0 } as any, { validateResult: false } as any),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("isin search timeout")), 10_000)),
    ]);
    const symbols = pickIsinSearchSymbols(result?.quotes || [], key);
    isinSymbolCache.set(key, symbols);
    return symbols;
  } catch {
    return []; // transient failure — do not cache as "not found"
  }
}

async function stockValueOnDate(
  portfolio: GainsPortfolio,
  holding: GainsHolding,
  boundaryDate: string,
): Promise<HistoricalHoldingValue | null> {
  if (!(holding.quantity > 0)) return null;
  let candidates: string[];
  if ((holding.ticker || "").trim()) {
    candidates = directTickerCandidates(holding, portfolio);
  } else {
    // Most statement rows carry an ISIN but no ticker — resolve it.
    const isin = rawIsin(holding);
    candidates = isin ? await resolveIsinSymbols(isin) : [];
  }
  if (candidates.length === 0) return null;
  const expectedCurrency = ((holding.currency || portfolio.currency || "INR") as string).toUpperCase();

  for (const symbol of candidates) {
    const key = `stock:${symbol}:${boundaryDate}:${expectedCurrency}`;
    if (priceCache.has(key)) {
      const cached = priceCache.get(key)!;
      if (cached) return { ...cached, marketValue: cached.marketValue * holding.quantity };
      continue;
    }
    const stored = await storedUnitPrice("YAHOO", symbol, expectedCurrency, boundaryDate).catch(() => null);
    if (stored && !historicalObservationNeedsRefresh(stored.priceDate, boundaryDate)) {
      priceCache.set(key, stored);
      return { ...stored, marketValue: stored.marketValue * holding.quantity };
    }
    try {
      const result: any = await Promise.race([
        yahooFinance.chart(symbol, {
          // Use a broad lookback so a suspended/illiquid listing can still use
          // the latest real close on or before the boundary. Historical
          // eligibility is bounded by date, not by an arbitrary freshness
          // cutoff; staleness is reported separately to the caller.
          period1: new Date(`${addDaysIso(boundaryDate, -45)}T00:00:00Z`),
          period2: new Date(`${addDaysIso(boundaryDate, 1)}T00:00:00Z`),
          interval: "1d",
        } as any, { validateResult: false } as any),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("historical chart timeout")), 12_000)),
      ]);
      // A resolved listing in another currency (or a minor unit like GBp
      // pence) would misvalue the holding — skip it.
      if (!isAcceptableQuoteCurrency(result?.meta?.currency, expectedCurrency)) continue;
      const candidatesOnOrBefore = (result?.quotes || [])
        .map((quote: any) => ({
          date: quoteDateIso(quote?.date),
          price: historicalQuotePrice(quote?.close ?? quote?.adjclose),
        }))
        .filter((quote: any) =>
          quote.date &&
          quote.date <= boundaryDate &&
          quote.price != null)
        .sort((a: any, b: any) => b.date.localeCompare(a.date));
      const quote = candidatesOnOrBefore[0];
      if (!quote) {
        if (stored) {
          priceCache.set(key, stored);
          return { ...stored, marketValue: stored.marketValue * holding.quantity };
        }
        priceCache.set(key, null);
        continue;
      }
      if (stored && stored.priceDate > quote.date) {
        priceCache.set(key, stored);
        return { ...stored, marketValue: stored.marketValue * holding.quantity };
      }
      const unitValue: HistoricalHoldingValue = {
        marketValue: quote.price,
        priceDate: quote.date,
        source: "historical_stock_close",
      };
      await persistAcceptedUnitPrice({
        provider: "YAHOO",
        providerInstrumentKey: symbol,
        observationDate: quote.date,
        unitPrice: quote.price,
        currency: expectedCurrency,
        evidenceMetadata: {
          source: "historical_chart",
          providerSymbol: symbol,
          reportedCurrency: result?.meta?.currency ?? null,
        },
      }).catch(() => {});
      priceCache.set(key, unitValue);
      return { ...unitValue, marketValue: unitValue.marketValue * holding.quantity };
    } catch {
      // Transient fetch failure — do not cache as "no price"; a later call
      // (or the next boundary) may succeed.
      if (stored) {
        priceCache.set(key, stored);
        return { ...stored, marketValue: stored.marketValue * holding.quantity };
      }
    }
  }

  return null;
}

function parseMfNavDate(raw: string): string | null {
  const parts = raw.split("-");
  if (parts.length !== 3) return null;
  if (parts[0].length === 4) {
    const iso = `${parts[0]}-${parts[1].padStart(2, "0")}-${parts[2].padStart(2, "0")}`;
    return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
  }
  const iso = `${parts[2]}-${parts[1].padStart(2, "0")}-${parts[0].padStart(2, "0")}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

function rawSchemeCode(holding: GainsHolding): string | null {
  const raw = holding.rawRowJson;
  const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : null;
  const value = holding.schemeCode ?? record?.schemeCode ?? record?.scheme_code;
  const code = typeof value === "string" || typeof value === "number"
    ? String(value).trim()
    : "";
  return /^\d+$/.test(code) ? code : null;
}

function rawIsin(holding: GainsHolding): string | null {
  const raw = holding.rawRowJson;
  const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : null;
  const value = holding.isin ?? record?.isin;
  const isin = typeof value === "string" ? value.trim().toUpperCase() : "";
  return /^[A-Z]{2}[A-Z0-9]{10}$/.test(isin) ? isin : null;
}

function exactPositionIdentity(row: {
  isin?: string | null;
  ticker?: string | null;
  schemeCode?: string | null;
  rawRowJson?: unknown;
}): string | null {
  const raw = row.rawRowJson && typeof row.rawRowJson === "object"
    ? row.rawRowJson as Record<string, unknown>
    : null;
  const rawIsin = row.isin ?? raw?.isin;
  const isin = typeof rawIsin === "string" ? rawIsin.trim().toUpperCase() : "";
  if (/^[A-Z]{2}[A-Z0-9]{10}$/.test(isin)) return `isin:${isin}`;
  const rawScheme = row.schemeCode ?? raw?.schemeCode ?? raw?.scheme_code;
  const scheme = rawScheme == null ? "" : String(rawScheme).trim();
  if (/^\d+$/.test(scheme)) return `scheme:${scheme}`;
  const ticker = typeof row.ticker === "string" ? row.ticker.trim().toUpperCase() : "";
  return ticker ? `ticker:${ticker}` : null;
}

async function resolveSchemeCode(holding: GainsHolding): Promise<string | null> {
  const storedCode = rawSchemeCode(holding);
  if (storedCode) return storedCode;
  const isin = rawIsin(holding);
  if (!isin) return null;
  const key = `isin:${isin}`;
  if (schemeCodeCache.has(key)) return schemeCodeCache.get(key)!;
  const match = await getAmfiNavByIsin(isin).catch(() => null);
  const code = match?.schemeCode ? String(match.schemeCode) : null;
  schemeCodeCache.set(key, code);
  return code;
}

async function mutualFundValueOnDate(
  holding: GainsHolding,
  boundaryDate: string,
): Promise<HistoricalHoldingValue | null> {
  if (!(holding.quantity > 0)) return null;
  const schemeCode = await resolveSchemeCode(holding);
  if (!schemeCode) return null;
  const key = `mf:${schemeCode}:${boundaryDate}`;
  if (priceCache.has(key)) {
    const cached = priceCache.get(key)!;
    return cached ? { ...cached, marketValue: cached.marketValue * holding.quantity } : null;
  }
  const stored = await storedUnitPrice("AMFI", schemeCode, "INR", boundaryDate).catch(() => null);
  if (stored && !historicalObservationNeedsRefresh(stored.priceDate, boundaryDate)) {
    priceCache.set(key, stored);
    return { ...stored, marketValue: stored.marketValue * holding.quantity };
  }

  const history = await fetchNavHistory(schemeCode).catch(() => null);
  const match = (history?.data || [])
    .map((entry: any) => ({
      date: parseMfNavDate(String(entry.date || "")),
      nav: Number(entry.nav),
    }))
    .filter((entry: any) =>
      entry.date &&
      entry.date <= boundaryDate &&
      Number.isFinite(entry.nav) &&
      entry.nav >= 0)
    .sort((a: any, b: any) => b.date.localeCompare(a.date))[0] as
      { date: string; nav: number } | undefined;

  if (!match) {
    if (stored) {
      priceCache.set(key, stored);
      return { ...stored, marketValue: stored.marketValue * holding.quantity };
    }
    priceCache.set(key, null);
    return null;
  }
  if (stored && stored.priceDate > match.date) {
    priceCache.set(key, stored);
    return { ...stored, marketValue: stored.marketValue * holding.quantity };
  }
  const unitValue: HistoricalHoldingValue = {
    marketValue: match.nav,
    priceDate: match.date,
    source: "historical_mf_nav",
  };
  await persistAcceptedUnitPrice({
    provider: "AMFI",
    providerInstrumentKey: schemeCode,
    observationDate: match.date,
    unitPrice: match.nav,
    currency: "INR",
    evidenceMetadata: { source: "historical_nav", schemeCode },
  }).catch(() => {});
  priceCache.set(key, unitValue);
  return { ...unitValue, marketValue: unitValue.marketValue * holding.quantity };
}

export async function historicalHoldingValue(
  portfolio: GainsPortfolio,
  holding: GainsHolding,
  boundaryDate: string,
): Promise<HistoricalHoldingValue | null> {
  if (portfolio.type === "MUTUAL_FUND") {
    return mutualFundValueOnDate(holding, boundaryDate);
  }
  if (portfolio.type === "DIRECT_EQUITY" || portfolio.type === "FOREIGN_STOCKS") {
    return stockValueOnDate(portfolio, holding, boundaryDate);
  }
  return null;
}

async function mapLimit<T, R>(
  values: T[],
  limit: number,
  fn: (value: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, values.length) }, async () => {
    while (next < values.length) {
      const index = next++;
      results[index] = await fn(values[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function buildBoundaryValuation(options: {
  requestedDate: string;
  portfolios: GainsPortfolio[];
  snapshots: GainsSnapshot[];
  getHoldings: (snapshotId: string) => Promise<GainsHolding[]>;
  scope: EntityScope;
  /** Scoped ledger rows used to reject snapshots with later position changes. */
  positionTransactions?: GainsPositionTransaction[];
  /** Name-only statement values are only usable for this freshness window. */
  maxSnapshotAgeDays?: number;
  valueHolding?: (
    portfolio: GainsPortfolio,
    holding: GainsHolding,
    requestedDate: string,
  ) => Promise<HistoricalHoldingValue | null>;
}): Promise<BoundaryValuation> {
  const {
    requestedDate,
    snapshots,
    getHoldings,
    scope,
    valueHolding = historicalHoldingValue,
    positionTransactions = [],
    maxSnapshotAgeDays = 7,
  } = options;
  const portfolios = options.portfolios.filter((portfolio) =>
    ["DIRECT_EQUITY", "MUTUAL_FUND", "FOREIGN_STOCKS"].includes(portfolio.type));
  const mutable = new Map<string, MutableCurrencyTotal>();
  const sources: BoundaryPortfolioSource[] = [];
  const warnings = new Set<string>();

  const getTotal = (currency: string) => {
    if (!mutable.has(currency)) mutable.set(currency, emptyMutableTotal());
    return mutable.get(currency)!;
  };

  for (const portfolio of portfolios) {
    const portfolioSnapshots = snapshots.filter((snapshot) => snapshot.portfolioId === portfolio.id);
    const snapshot = selectSnapshotOnOrBefore(portfolioSnapshots, requestedDate);
    if (!snapshot) {
      if (inEntityScope(portfolio, null, scope)) {
        const total = getTotal(currencyOf(portfolio));
        total.forcedIncomplete = true;
        total.unpricedCount += 1;
        warnings.add(`No dated holding snapshot exists for ${portfolio.name} on or before ${requestedDate}.`);
        sources.push({
          portfolioId: portfolio.id,
          portfolioName: portfolio.name,
          portfolioType: portfolio.type,
          snapshotDate: null,
          requestedDate,
          pricedCount: 0,
          unpricedCount: 1,
          priceDateFrom: null,
          priceDateTo: null,
          status: "missing_snapshot",
        });
      }
      continue;
    }

    const snapshotDate = parseSnapshotAsOf(snapshot.asOfDate)!;
    let holdings = (await options.getHoldings(snapshot.id))
      .filter((holding) => inEntityScope(portfolio, holding, scope));
    const tooOld = snapshotDate < addDaysIso(requestedDate, -maxSnapshotAgeDays);
    const intervening = positionTransactions.filter((transaction) =>
      transaction.portfolioId === portfolio.id &&
      transaction.tradeDate > snapshotDate &&
      transaction.tradeDate <= requestedDate);
    const hasOnlyExactlyIdentifiedHoldings = holdings.length > 0 && holdings.every((holding) =>
      !!rawIsin(holding) || !!rawSchemeCode(holding) || !!(holding.ticker || "").trim());
    let positionGap: string | null = null;
    if (intervening.length > 0) {
      const byIdentity = new Map<string, number[]>();
      holdings.forEach((holding, index) => {
        const identity = exactPositionIdentity(holding);
        if (!identity) return;
        if (!byIdentity.has(identity)) byIdentity.set(identity, []);
        byIdentity.get(identity)!.push(index);
      });
      const adjusted = holdings.map((holding) => ({ ...holding }));
      // Cost removed by a sale is retained only long enough to validate and
      // reverse that exact appended ledger row. This lets a valid undo restore
      // the original quantity/cost without mistaking sale proceeds for cost.
      const reversedSaleCost = new Map<string, number>();
      for (const transaction of intervening) {
        const action = (transaction.action || "").toUpperCase();
        if (action === "DIVIDEND") continue;
        const identity = exactPositionIdentity(transaction);
        const candidates = identity ? byIdentity.get(identity) || [] : [];
        if (!identity || candidates.length !== 1) {
          positionGap = `${portfolio.name}: intervening activity lacks a unique exact holding identifier.`;
          break;
        }
        const index = candidates[0];
        const target = adjusted[index];
        const targetEntity = target.entityId || portfolio.entityId || null;
        const transactionEntity = transaction.entityId || portfolio.entityId || null;
        const transactionCurrency = (transaction.currency || portfolio.currency || "INR").toUpperCase();
        if (
          transaction.needsReview ||
          transactionEntity !== targetEntity ||
          transactionCurrency !== currencyOf(portfolio, target) ||
          transaction.quantity == null ||
          !Number.isFinite(transaction.quantity) ||
          (!transaction.reversalOfTransactionId && transaction.quantity < 0)
        ) {
          positionGap = `${target.companyName}: intervening activity has incomplete entity, currency, or quantity evidence.`;
          break;
        }
        const oldQuantity = target.quantity;
        const oldCost = costOf(target);
        if (oldCost == null) {
          positionGap = `${target.companyName}: cost evidence is incomplete for quantity reconciliation.`;
          break;
        }
        const quantity = transaction.reversalOfTransactionId
          ? Math.abs(transaction.quantity)
          : transaction.quantity;
        if (action === "BUY" || action === "SWITCH_IN") {
          if (transaction.amount == null || !Number.isFinite(transaction.amount) ||
            (transaction.reversalOfTransactionId && transaction.amount >= 0)) {
            positionGap = `${target.companyName}: intervening purchase cost evidence is incomplete.`;
            break;
          }
          const restoredCost = transaction.reversalOfTransactionId
            ? reversedSaleCost.get(transaction.reversalOfTransactionId)
            : undefined;
          if (transaction.reversalOfTransactionId && restoredCost == null) {
            positionGap = `${target.companyName}: reversal cannot be matched to an intervening sale with cost evidence.`;
            break;
          }
          target.quantity += quantity;
          target.purchaseValue = oldCost + (restoredCost ?? (
            Math.abs(transaction.amount) + (Number.isFinite(transaction.charges) ? transaction.charges! : 0)
          ));
        } else if (action === "SELL" || action === "SWITCH_OUT") {
          if (transaction.reversalOfTransactionId && (transaction.amount == null ||
            !Number.isFinite(transaction.amount) || transaction.amount >= 0)) {
            positionGap = `${target.companyName}: reversal sale has invalid signed amount evidence.`;
            break;
          }
          if (quantity > oldQuantity + 1e-9) {
            positionGap = `${target.companyName}: intervening sale exceeds the statement quantity.`;
            break;
          }
          target.quantity = oldQuantity - quantity;
          target.purchaseValue = oldQuantity > 0 ? oldCost * (target.quantity / oldQuantity) : 0;
          if (transaction.id) reversedSaleCost.set(
            transaction.id,
            oldCost - (target.purchaseValue || 0),
          );
        } else {
          positionGap = `${target.companyName}: unsupported intervening action ${action || "(missing)"}.`;
          break;
        }
      }
      if (!positionGap) holdings = adjusted;
    }
    // Exact-identifier public holdings can be repriced from an old statement,
    // including safely reconciled intervening ledger quantities.
    if ((tooOld && !hasOnlyExactlyIdentifiedHoldings) || positionGap) {
      if (holdings.length > 0) {
        holdings.forEach((holding) => {
          const total = getTotal(currencyOf(portfolio, holding));
          total.holdingCount += 1;
          total.unpricedCount += 1;
        });
      } else if (inEntityScope(portfolio, null, scope)) {
        const total = getTotal(currencyOf(portfolio));
        total.forcedIncomplete = true;
        total.unpricedCount += 1;
      }
      const reason = tooOld && !hasOnlyExactlyIdentifiedHoldings
        ? `The latest snapshot for ${portfolio.name} is ${snapshotDate}, more than ${maxSnapshotAgeDays} days before ${requestedDate}.`
        : positionGap!;
      warnings.add(reason);
      sources.push({
        portfolioId: portfolio.id,
        portfolioName: portfolio.name,
        portfolioType: portfolio.type,
        snapshotDate,
        requestedDate,
        pricedCount: 0,
        unpricedCount: holdings.length || 1,
        priceDateFrom: null,
        priceDateTo: null,
        status: tooOld && !hasOnlyExactlyIdentifiedHoldings ? "stale_snapshot" : "position_changed",
      });
      continue;
    }
    if (holdings.length === 0) {
      const isAuthoritativeEmpty =
        snapshotDate === requestedDate &&
        inEntityScope(portfolio, null, scope);
      if (isAuthoritativeEmpty) {
        const total = getTotal(currencyOf(portfolio));
        total.authoritativeZeroCount += 1;
      }
      sources.push({
        portfolioId: portfolio.id,
        portfolioName: portfolio.name,
        portfolioType: portfolio.type,
        snapshotDate,
        requestedDate,
        pricedCount: 0,
        unpricedCount: 0,
        priceDateFrom: null,
        priceDateTo: null,
        status: isAuthoritativeEmpty ? "empty_snapshot" : "no_in_scope_holdings",
      });
      continue;
    }

    const priceDates: string[] = [];
    let portfolioPriced = 0;
    let portfolioUnpriced = 0;
    await mapLimit(holdings, 5, async (holding) => {
      const currency = currencyOf(portfolio, holding);
      const total = getTotal(currency);
      total.holdingCount += 1;
      const cost = costOf(holding);
      if (cost == null) {
        total.unpricedCount += 1;
        portfolioUnpriced += 1;
        return;
      }

      let marketValue: number | null = null;
      if (holding.quantity === 0) {
        marketValue = 0;
        total.historicalPricedCount += 1;
        priceDates.push(requestedDate);
      } else if (
        snapshotDate === requestedDate &&
        holding.currentValue != null &&
        Number.isFinite(holding.currentValue)
      ) {
        marketValue = holding.currentValue;
        total.statementPricedCount += 1;
        priceDates.push(snapshotDate);
      } else {
        const historical = await valueHolding(portfolio, holding, requestedDate);
        if (historical) {
          marketValue = historical.marketValue;
          total.historicalPricedCount += 1;
          priceDates.push(historical.priceDate);
        }
      }

      if (marketValue == null || !Number.isFinite(marketValue)) {
        total.unpricedCount += 1;
        portfolioUnpriced += 1;
        return;
      }
      total.pricedCount += 1;
      total.partialCost += cost;
      total.partialValue += marketValue;
      total.partialGain += marketValue - cost;
      portfolioPriced += 1;
    });

    if (portfolioUnpriced > 0) {
      warnings.add(`${portfolioUnpriced} holding${portfolioUnpriced === 1 ? "" : "s"} in ${portfolio.name} could not be valued at ${requestedDate}.`);
    }
    const sortedPriceDates = priceDates.sort();
    sources.push({
      portfolioId: portfolio.id,
      portfolioName: portfolio.name,
      portfolioType: portfolio.type,
      snapshotDate,
      requestedDate,
      pricedCount: portfolioPriced,
      unpricedCount: portfolioUnpriced,
      priceDateFrom: sortedPriceDates[0] || null,
      priceDateTo: sortedPriceDates[sortedPriceDates.length - 1] || null,
      status: portfolioUnpriced > 0 ? "partial" : "complete",
    });
  }

  const totals: Record<string, BoundaryCurrencyTotal> = {};
  for (const [currency, total] of Array.from(mutable.entries())) {
    const complete =
      !total.forcedIncomplete &&
      total.unpricedCount === 0 &&
      (total.pricedCount > 0 || total.authoritativeZeroCount > 0);
    totals[currency] = {
      gain: complete ? total.partialGain : null,
      cost: complete ? total.partialCost : null,
      value: complete ? total.partialValue : null,
      partialGain: total.partialGain,
      partialCost: total.partialCost,
      partialValue: total.partialValue,
      holdingCount: total.holdingCount,
      pricedCount: total.pricedCount,
      statementPricedCount: total.statementPricedCount,
      historicalPricedCount: total.historicalPricedCount,
      unpricedCount: total.unpricedCount,
      complete,
    };
  }

  return {
    requestedDate,
    totals,
    sources,
    warnings: Array.from(warnings),
    complete: Object.values(totals).length > 0 &&
      Object.values(totals).every((total) => total.complete),
  };
}

/**
 * Values a safely resolved LRS holding using only persisted dated observations.
 * The mapping resolver is intentionally kept outside this function so account
 * scope, classifier eligibility, and exact-public provenance remain centralized
 * in the live LRS pricing resolvers.
 */
export async function historicalResolvedLrsHoldingValue(
  portfolio: GainsPortfolio,
  holding: GainsHolding,
  mapping: InstrumentIdentityResolution,
  boundaryDate: string,
): Promise<HistoricalHoldingValue | null> {
  if (!(holding.quantity > 0)) return null;
  const metadata = mapping.evidenceMetadata as Record<string, unknown> | null;
  const provider = String(metadata?.provider || "");
  const providerInstrumentKey = String(metadata?.providerInstrumentKey || mapping.ticker || "").trim();
  const nativeCurrency = String(metadata?.nativeCurrency || "").toUpperCase();
  const targetCurrency = currencyOf(portfolio, holding);
  if (
    !["YAHOO", "FT_FUNDS"].includes(provider)
    || !providerInstrumentKey
    || !/^[A-Z]{3}$/.test(nativeCurrency)
  ) return null;
  const [unitPrice, fxRate] = await Promise.all([
    storedUnitPrice(provider as "YAHOO" | "FT_FUNDS", providerInstrumentKey, nativeCurrency, boundaryDate)
      .catch(() => null),
    storedFxRate(nativeCurrency, targetCurrency, boundaryDate),
  ]);
  if (!unitPrice || fxRate == null || !(fxRate > 0)) return null;
  return {
    marketValue: unitPrice.marketValue * holding.quantity * fxRate,
    priceDate: unitPrice.priceDate,
    source: unitPrice.source,
  };
}

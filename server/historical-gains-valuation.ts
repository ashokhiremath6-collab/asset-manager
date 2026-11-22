import YahooFinanceDefault from "yahoo-finance2";
import { getAmfiNavByIsin } from "./mf-data";
import { fetchMfNavWindow } from "./mf-nav-window";
import { toYahooTicker } from "./financial-data";
import {
  addDaysIso,
  parseSnapshotAsOf,
  selectSnapshotOnOrBefore,
  type SnapshotLike,
} from "./gains-statement";

const YahooFinance = (YahooFinanceDefault as any).default || YahooFinanceDefault;
const yahooFinance = new YahooFinance();

/** Exact stored/approved symbol only; no provider name search at this boundary. */
export async function fetchIntelligenceStockChart(symbol: string, start: string, end: string): Promise<any> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      yahooFinance.chart(symbol, {
        period1: new Date(`${addDaysIso(start, -10)}T00:00:00Z`),
        period2: new Date(`${addDaysIso(end, 1)}T00:00:00Z`),
        interval: "1d", events: "div|split",
      } as any, { validateResult: false } as any),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Historical stock price service timed out")), 12000); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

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
  portfolioId?: string | null;
  tradeDate: string;
  action?: string;
}

export interface HistoricalHoldingValue {
  marketValue: number;
  priceDate: string;
  source: "historical_stock_close" | "historical_mf_nav" | "current_stock_mark"
    | "approved_current_stock_estimate" | "saved_stock_statement";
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

export class RetryableMfNavError extends Error {
  constructor() {
    super("NAV lookup temporarily failed or timed out. Retry the fund history report.");
    this.name = "RetryableMfNavError";
  }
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

/** Price lookup policy is explicit: other reports retain their strict freshness rule. */
export async function stockCloseOnOrBefore(input: {
  symbol: string; date: string; currency: string; nearestPrior?: boolean;
  requireReportedCurrency?: boolean;
  requireInstrumentType?: string;
  fetchChart?: (start: string, end: string) => Promise<any>;
}): Promise<HistoricalHoldingValue | null> {
  const fetchChart = input.fetchChart ?? (async (start: string, end: string) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        yahooFinance.chart(input.symbol, {
          period1: new Date(`${start}T00:00:00Z`),
          period2: new Date(`${end}T00:00:00Z`), interval: "1d",
        } as any, { validateResult: false } as any),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("historical chart timeout")), 12000); }),
      ]);
    } finally { if (timer) clearTimeout(timer); }
  });
  // Normal liquid stocks use a small request. Only gaps trigger the provider's
  // full available history; never choose a later close to fill a historical gap.
  const starts = [addDaysIso(input.date, -10), ...(input.nearestPrior ? ["1970-01-01"] : [])];
  for (const start of starts) {
    try {
      const result = await fetchChart(start, addDaysIso(input.date, 1));
      if (input.requireInstrumentType && result?.meta?.instrumentType !== input.requireInstrumentType) return null;
      if (input.requireReportedCurrency && typeof result?.meta?.currency !== "string") return null;
      if (input.requireReportedCurrency && !result.meta.currency.trim()) return null;
      if (!isAcceptableQuoteCurrency(result?.meta?.currency, input.currency)) return null;
      const quotes = (result?.quotes || []).map((q: any) => ({
        date: quoteDateIso(q?.date), price: Number(q?.close),
      })).filter((q: any) => q.date && q.date <= input.date && Number.isFinite(q.price) && q.price > 0)
        .sort((a: any, b: any) => b.date.localeCompare(a.date));
      const quote = quotes[0];
      if (quote && (input.nearestPrior || quote.date >= addDaysIso(input.date, -7))) {
        return { marketValue: quote.price, priceDate: quote.date, source: "historical_stock_close" };
      }
    } catch {
      // A second bounded request also recovers a transient short-window failure.
    }
  }
  return null;
}

async function stockValueOnDate(
  portfolio: GainsPortfolio,
  holding: GainsHolding,
  boundaryDate: string,
  nearestPrior = false,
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
    const key = `stock:${symbol}:${boundaryDate}:${expectedCurrency}:${nearestPrior ? "nearest" : "strict"}`;
    if (priceCache.has(key)) {
      const cached = priceCache.get(key)!;
      if (cached) return { ...cached, marketValue: cached.marketValue * holding.quantity };
      continue;
    }
    try {
      const unitValue = await stockCloseOnOrBefore({ symbol, date: boundaryDate, currency: expectedCurrency, nearestPrior });
      if (!unitValue) continue; // Absence and transient provider failures must remain retryable.
      priceCache.set(key, unitValue);
      return { ...unitValue, marketValue: unitValue.marketValue * holding.quantity };
    } catch {
      // Transient fetch failure — do not cache as "no price"; a later call
      // (or the next boundary) may succeed.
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

async function resolveSchemeCode(holding: GainsHolding): Promise<string | null> {
  const storedCode = rawSchemeCode(holding);
  if (storedCode) return storedCode;
  const isin = rawIsin(holding);
  if (!isin) return null;
  const key = `isin:${isin}`;
  if (schemeCodeCache.has(key)) return schemeCodeCache.get(key)!;
  const match = await getAmfiNavByIsin(isin).catch(() => null);
  const code = match?.schemeCode ? String(match.schemeCode) : null;
  // A failed/empty catalog lookup must not poison identity resolution until restart.
  if (code) schemeCodeCache.set(key, code);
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

  const history = await fetchMfNavWindow(schemeCode, boundaryDate).catch(() => null);
  // Do not turn transport failures into permanently cached missing historical prices.
  if (!history) throw new RetryableMfNavError();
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

  if (!match || match.date < addDaysIso(boundaryDate, -7)) {
    return null;
  }
  const unitValue: HistoricalHoldingValue = {
    marketValue: match.nav,
    priceDate: match.date,
    source: "historical_mf_nav",
  };
  priceCache.set(key, unitValue);
  return { ...unitValue, marketValue: unitValue.marketValue * holding.quantity };
}

export async function historicalHoldingValue(
  portfolio: GainsPortfolio,
  holding: GainsHolding,
  boundaryDate: string,
  options?: { nearestPrior?: boolean; reportRetryableMfErrors?: boolean },
): Promise<HistoricalHoldingValue | null> {
  if (portfolio.type === "MUTUAL_FUND") {
    try {
      return await mutualFundValueOnDate(holding, boundaryDate);
    } catch (error) {
      if (error instanceof RetryableMfNavError && !options?.reportRetryableMfErrors) return null;
      throw error;
    }
  }
  if (portfolio.type === "DIRECT_EQUITY" || portfolio.type === "FOREIGN_STOCKS") {
    return stockValueOnDate(portfolio, holding, boundaryDate, options?.nearestPrior);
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
  /** Older statement positions are only usable for a short, trade-free gap. */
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
    const holdings = (await options.getHoldings(snapshot.id))
      .filter((holding) => inEntityScope(portfolio, holding, scope));
    const tooOld = snapshotDate < addDaysIso(requestedDate, -maxSnapshotAgeDays);
    const positionChanged = positionTransactions.some((transaction) =>
      transaction.portfolioId === portfolio.id &&
      transaction.tradeDate > snapshotDate &&
      transaction.tradeDate <= requestedDate);
    if (tooOld || positionChanged) {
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
      const reason = tooOld
        ? `The latest snapshot for ${portfolio.name} is ${snapshotDate}, more than ${maxSnapshotAgeDays} days before ${requestedDate}.`
        : `A scoped trade changed ${portfolio.name} after its ${snapshotDate} snapshot.`;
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
        status: tooOld ? "stale_snapshot" : "position_changed",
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
      if (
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
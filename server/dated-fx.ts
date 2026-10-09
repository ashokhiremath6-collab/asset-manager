import { currentIstIsoDate } from "@shared/ist-date";
import { normalizeInvestmentCurrency } from "@shared/investment-currency";
import type { ValuationMark } from "@shared/valuation-mark";

export type DatedFxResult = {
  status: "available" | "unavailable";
  currency: string;
  rateToInr: number | null;
  requestedDate: string;
  date: string | null;
  source: string;
  message?: string;
  valuation?: ValuationMark;
};

type FetchLike = (input: string, init?: RequestInit) => Promise<{
  ok: boolean;
  json(): Promise<unknown>;
}>;
type Quote = { date: string; rate: number };
type AnnualCache = { quotes: Map<string, number>; expiresAt: number };
export type DatedFxPersistence = {
  load(currency: string, year: string): Promise<{
    quotes: Quote[]; expiresAt: number;
  } | null>;
  save(value: { currency: string; year: string; quotes: Quote[]; expiresAt: number }): Promise<void>;
};

const caches = new Map<string, AnnualCache>();
const inFlight = new Map<string, Promise<void>>();
const CACHE_MS = 6 * 60 * 60 * 1000;
const FAILURE_CACHE_MS = 30 * 1000;
const MAX_CACHE_ENTRIES = 64;
const NETWORK_TIMEOUT_MS = 5_000;

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function unixSeconds(date: string): number {
  return Math.floor(new Date(`${date}T00:00:00.000Z`).getTime() / 1000);
}

function dateInTimeZone(timestamp: number, timeZone: string): string | null {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date(timestamp * 1000));
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return values.year && values.month && values.day
      ? `${values.year}-${values.month}-${values.day}`
      : null;
  } catch {
    return null;
  }
}

function parseYahooQuotes(payload: any, expectedSymbol: string): Quote[] | null {
  const result = payload?.chart?.result?.[0];
  const meta = result?.meta;
  if (String(meta?.symbol || "").toUpperCase() !== expectedSymbol
      || String(meta?.currency || "").toUpperCase() !== "INR"
      || typeof meta?.exchangeTimezoneName !== "string") {
    return null;
  }
  // Reject invalid timezone metadata rather than assigning UTC dates to an
  // unidentified market session.
  if (dateInTimeZone(0, meta.exchangeTimezoneName) == null) return null;

  const timestamps: unknown[] = Array.isArray(result?.timestamp) ? result.timestamp : [];
  const closes: unknown[] = Array.isArray(result?.indicators?.quote?.[0]?.close)
    ? result.indicators.quote[0].close
    : [];
  const quotes: Quote[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const timestamp = Number(timestamps[i]);
    const rate = Number(closes[i]);
    if (!Number.isFinite(timestamp) || !Number.isFinite(rate) || rate <= 0) continue;
    const date = dateInTimeZone(timestamp, meta.exchangeTimezoneName);
    if (date) quotes.push({ date, rate });
  }
  return quotes;
}

function setCache(key: string, entry: AnnualCache): void {
  caches.delete(key);
  caches.set(key, entry);
  while (caches.size > MAX_CACHE_ENTRIES) {
    const oldest = caches.keys().next().value;
    if (oldest == null) break;
    caches.delete(oldest);
  }
}

function getCache(key: string, now: number): AnnualCache | null {
  const entry = caches.get(key);
  if (!entry || entry.expiresAt <= now) {
    if (entry) caches.delete(key);
    return null;
  }
  caches.delete(key);
  caches.set(key, entry);
  return entry;
}

async function fetchAnnualWindow(
  currency: string,
  requestedDate: string,
  fetcher: FetchLike,
  now: () => number,
  persistence?: DatedFxPersistence,
): Promise<void> {
  const year = requestedDate.slice(0, 4);
  const key = `${currency}:${year}`;
  const previous = caches.get(key);
  if (getCache(key, now())) return;

  const pending = inFlight.get(key);
  if (pending) {
    await pending;
    return;
  }

  const task = (async () => {
    let saved = previous?.quotes.size ? previous : null;
    if (persistence) {
      try {
        const durable = await persistence.load(currency, year);
        if (durable?.quotes.length) {
          saved = { quotes: new Map(durable.quotes.map(quote => [quote.date, quote.rate])),
            expiresAt: durable.expiresAt };
          if (saved.expiresAt > now()) {
            setCache(key, saved);
            return;
          }
        }
      } catch {
        console.warn("[dated-fx] Persistent rate cache could not be read");
      }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);
    const cacheFailure = () => setCache(key, {
      quotes: saved?.quotes ?? new Map(),
      expiresAt: now() + FAILURE_CACHE_MS,
    });
    try {
      const symbol = `${currency}INR=X`;
      // One padded annual series serves all rows in the same reporting year,
      // including the seven prior days needed for early-January requests.
      const start = addDays(`${year}-01-01`, -7);
      const end = addDays(`${year}-12-31`, 1);
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`
        + `?period1=${unixSeconds(start)}&period2=${unixSeconds(end)}&interval=1d&events=history`;
      for (const host of ["query1", "query2"]) {
        try {
          const response = await fetcher(url.replace("query1", host), {
            signal: controller.signal,
            headers: { "User-Agent": "Mozilla/5.0 dated-fx/1.0" },
          });
          if (!response.ok) continue;
          const quotes = parseYahooQuotes(await response.json(), symbol);
          if (!quotes?.length) continue;
          const expiresAt = now() + CACHE_MS;
          setCache(key, { quotes: new Map(quotes.map(quote => [quote.date, quote.rate])), expiresAt });
          if (persistence) {
            try {
              await persistence.save({ currency, year, quotes, expiresAt });
            } catch {
              console.warn("[dated-fx] Verified rates could not be persisted");
            }
          }
          return;
        } catch {
          if (controller.signal.aborted) break;
        }
      }
      cacheFailure();
    } catch {
      cacheFailure();
    } finally {
      clearTimeout(timer);
    }
  })();
  inFlight.set(key, task);
  try {
    await task;
  } finally {
    if (inFlight.get(key) === task) inFlight.delete(key);
  }
}

export async function getDatedFxRate(
  currencyInput: unknown,
  requestedDate = currentIstIsoDate(),
  options: { fetcher?: FetchLike; now?: () => number; persistence?: DatedFxPersistence } = {},
): Promise<DatedFxResult> {
  const currency = normalizeInvestmentCurrency(currencyInput);
  if (!currency) {
    return {
      status: "unavailable", currency: String(currencyInput || "").trim().toUpperCase(),
      rateToInr: null, requestedDate, date: null, source: "none",
      message: "A valid ISO 4217 currency is required",
    };
  }
  if (currency === "INR") {
    return {
      status: "available", currency, rateToInr: 1, requestedDate,
      date: requestedDate, source: "Indian rupee (identity rate)",
    };
  }

  const fetcher = options.fetcher ?? (globalThis.fetch as FetchLike);
  const now = options.now ?? Date.now;
  // Injected fetchers remain isolated from the application database in tests.
  const persistence = options.persistence ?? (options.fetcher ? undefined
    : (await import("./dated-fx-cache")).datedFxPersistence);
  await fetchAnnualWindow(currency, requestedDate, fetcher, now, persistence);
  const cached = getCache(`${currency}:${requestedDate.slice(0, 4)}`, now());
  if (cached) {
    for (let days = 0; days <= 7; days++) {
      const quoteDate = addDays(requestedDate, -days);
      const rate = cached.quotes.get(quoteDate);
      if (rate != null) {
        return {
          status: "available", currency, rateToInr: rate, requestedDate,
          date: quoteDate, source: `Yahoo Finance ${currency}INR=X daily close`,
        };
      }
    }
  }
  return {
    status: "unavailable", currency, rateToInr: null, requestedDate,
    date: null, source: `Yahoo Finance ${currency}INR=X daily close`,
    message: "No exchange-rate quote was available on or before the requested date within 7 days",
  };
}

export function clearDatedFxCacheForTests(): void {
  caches.clear();
  inFlight.clear();
}
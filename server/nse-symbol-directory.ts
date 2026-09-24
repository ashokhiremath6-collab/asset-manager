import { eq } from "drizzle-orm";
import { systemCache } from "@shared/schema";
import { db } from "./db";
import { expectedQuoteDate } from "./daily-quote";

const CACHE_KEY = "official_nse_equity_isin_symbols";
const NSE_EQUITY_CSV = "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv";
const RELOAD_MS = 60_000;
const MAX_AGE_MS = 7 * 24 * 60 * 60_000;
let loadedAt = 0;
let fetchedAt = 0;
let symbols = new Map<string, string>();
let loading: Promise<ReadonlyMap<string, string>> | null = null;

function csvFields(line: string): string[] {
  const fields: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') {
      if (quoted && line[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (line[i] === "," && !quoted) {
      fields.push(field.trim());
      field = "";
    } else field += line[i];
  }
  if (quoted) throw new Error("Unclosed quote in NSE security list");
  fields.push(field.trim());
  return fields;
}

/** Reject a truncated, malformed or ambiguous official file rather than misprice a holding. */
export function parseNseEquitySymbols(csv: string, minimumRows = 1): Map<string, string> {
  const lines = csv.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  const header = csvFields(lines.shift() || "").map((field) => field.toUpperCase());
  const symbolIndex = header.indexOf("SYMBOL");
  const isinIndex = header.indexOf("ISIN NUMBER");
  const seriesIndex = header.indexOf("SERIES");
  if (symbolIndex < 0 || isinIndex < 0 || seriesIndex < 0) throw new Error("Unexpected NSE security-list columns");
  const directory = new Map<string, string>();
  for (const line of lines) {
    if (!line.trim()) continue;
    const fields = csvFields(line);
    const isin = fields[isinIndex]?.toUpperCase();
    const symbol = fields[symbolIndex]?.toUpperCase();
    if (!/^IN[A-Z0-9]{10}$/.test(isin || "") || !/^[A-Z0-9&-]+$/.test(symbol || "") ||
        !fields[seriesIndex]) throw new Error("Invalid NSE security-list row");
    if (directory.has(isin!)) throw new Error(`Ambiguous NSE listing for ISIN ${isin}`);
    directory.set(isin!, `${symbol}.NS`);
  }
  if (directory.size < minimumRows) throw new Error("Incomplete NSE security list");
  return directory;
}

export async function loadOfficialNseSymbols(): Promise<ReadonlyMap<string, string>> {
  if (Date.now() - loadedAt < RELOAD_MS) {
    return Date.now() - fetchedAt <= MAX_AGE_MS ? symbols : new Map();
  }
  if (loading) return loading;
  loading = (async () => {
    const [row] = await db.select().from(systemCache).where(eq(systemCache.key, CACHE_KEY));
    if (row) {
      try {
        const parsed = JSON.parse(row.value);
        const values = Object.entries(parsed.symbols || {}) as [string, string][];
        if (values.length >= 1000 && values.every(([isin, symbol]) =>
          /^IN[A-Z0-9]{10}$/.test(isin) && /^[A-Z0-9&-]+\.NS$/.test(symbol))) {
          symbols = new Map(values);
          fetchedAt = row.updatedAt.getTime();
        } else throw new Error("Invalid cached NSE security list");
      } catch (error: any) {
        console.warn("[nse-symbols] Ignoring invalid cached directory:", error?.message || error);
        symbols = new Map();
        fetchedAt = 0;
      }
    }
    loadedAt = Date.now();
    return Date.now() - fetchedAt <= MAX_AGE_MS ? symbols : new Map();
  })().finally(() => { loading = null; });
  return loading;
}

/** Called by the EOD worker, never a normal page request. Does not edit security_master. */
export async function refreshOfficialNseSymbols(): Promise<void> {
  await loadOfficialNseSymbols();
  const now = new Date();
  if (fetchedAt && Date.now() - fetchedAt < MAX_AGE_MS &&
      expectedQuoteDate("NSE.NS", new Date(fetchedAt)) === expectedQuoteDate("NSE.NS", now)) return;
  const response = await fetch(NSE_EQUITY_CSV, { signal: AbortSignal.timeout(5_000) });
  if (!response.ok) throw new Error(`NSE securities list returned ${response.status}`);
  const directory = parseNseEquitySymbols(await response.text(), 1000);
  await db.insert(systemCache).values({
    key: CACHE_KEY, value: JSON.stringify({ symbols: Object.fromEntries(directory) }), updatedAt: now,
  }).onConflictDoUpdate({
    target: systemCache.key,
    set: { value: JSON.stringify({ symbols: Object.fromEntries(directory) }), updatedAt: now },
  });
  symbols = directory;
  fetchedAt = now.getTime();
  loadedAt = Date.now();
  console.log(`[nse-symbols] Verified ${directory.size} ISIN-to-symbol listings`);
}
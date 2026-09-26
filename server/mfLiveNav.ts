/**
 * Live AMFI NAV overlay for mutual fund holdings.
 *
 * Shared by /api/portfolios/mf-consolidated, /api/dashboard and
 * /api/family-groups/summary so all three surfaces reprice MF holdings the
 * same way: match by ISIN (rawRowJson.isin / ticker "INF…") first, then by
 * stored scheme code via company name; reprice units × latest NAV; totals
 * stay snapshot base + live delta so unmatched holdings keep statement values.
 */
import { fetchAmfiCurrentNavs } from "./mf-data";
import { storage } from "./storage";
import { assetDateToIso } from "@shared/asset-date";
import { navWorkingDayAge } from "@shared/india-nav-working-days";
import { buildValuationMark, type ValuationMark } from "@shared/valuation-mark";

export interface LiveNavHit {
  nav: number;
  date: string;
  /** Exact AMFI identity used for the verified match. */
  schemeCode?: string;
}

export interface MfLiveNavOverlay {
  /** false when AMFI is unreachable — callers keep statement values */
  active: boolean;
  cacheState: "fresh" | "stale" | "empty";
  cacheUpdatedAt: number | null;
  refreshPending: boolean;
  /** Live NAV for a holding, or null when the fund can't be matched. */
  lookup(h: {
    quantity?: number | null;
    isin?: string | null;
    ticker?: string | null;
    companyName?: string | null;
    rawRowJson?: unknown;
  }): LiveNavHit | null;
}

/** AMFI dates are "DD-Mon-YYYY" free text — parse before comparing, never lexically. */
export function parseAmfiDate(s: string): number {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(s.trim());
  if (!m) return 0;
  const months: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  const mo = months[m[2].toLowerCase()];
  if (mo === undefined) return 0;
  const day = +m[1];
  const year = +m[3];
  const parsed = Date.UTC(year, mo, day);
  const roundTrip = new Date(parsed);
  return roundTrip.getUTCFullYear() === year && roundTrip.getUTCMonth() === mo && roundTrip.getUTCDate() === day
    ? parsed
    : 0;
}

/**
 * Use the same one-working-day tolerance as portfolio XIRR, in India time.
 */
export function isAmfiNavDateStale(date: string | null, now = new Date()): boolean {
  if (!date) return true;
  const dateMs = parseAmfiDate(date);
  if (!dateMs) return true;
  const today = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const iso = new Date(dateMs).toISOString().slice(0, 10);
  if (iso > today) return true;
  const age = navWorkingDayAge(iso, today);
  return age == null || age > 1;
}

function amfiDateToIso(date: string | null | undefined): string | null {
  const time = date ? parseAmfiDate(date) : 0;
  return time ? new Date(time).toISOString().slice(0, 10) : null;
}

function expectedAmfiDate(now: Date): string {
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function statementDate(holding: any): string | null {
  const raw = holding.rawRowJson && typeof holding.rawRowJson === "object"
    ? holding.rawRowJson as Record<string, unknown>
    : {};
  const priorStatementDate = holding.valuation
    && (holding.valuation.source === "statement" || holding.valuation.source === "manual")
    ? holding.valuation.asOfDate
    : null;
  return [
    holding.asOfDate,
    holding.valuationDate,
    raw.asOfDate,
    raw.valuationDate,
    raw["Valuation Date"],
    raw["valuation date"],
    priorStatementDate,
  ]
    .map((value) => assetDateToIso(typeof value === "string" ? value : null))
    .filter((value): value is string => !!value)
    .sort()
    .at(-1) ?? null;
}

function statementSource(holding: any): "statement" | "manual" {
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

function statementMark(holding: any, now: Date, expectedDate: string): ValuationMark {
  const value = typeof holding.currentValue === "number" && Number.isFinite(holding.currentValue)
    ? holding.currentValue
    : null;
  return buildValuationMark({
    value,
    currency: String(holding.currency || "INR").trim().toUpperCase() || "INR",
    asOfDate: statementDate(holding),
    source: statementSource(holding),
    expectedDate,
    reason: null,
  }, now);
}

// ---------------------------------------------------------------------------
// Scheme-name matching. Statement fund names are abbreviated free text
// ("SBI Large & Midcap Fund-Reg(G)", "Canara Rob Emerg Equities Fund-Reg(G)")
// while AMFI publishes full names ("SBI LARGE & MIDCAP FUND- REGULAR PLAN
// -Growth"). We normalize both sides to token sets and require EVERY
// distinctive holding token to match a scheme token (exact or prefix, so
// "emerg" → "emerging", "rob" → "robeco"), with strict plan/payout agreement
// (direct vs regular, growth vs IDCW). Ambiguous matches are rejected —
// a stale statement value beats a wrong fund's NAV.
// ---------------------------------------------------------------------------

/**
 * Known fund RENAMES (units unchanged — safe to reprice under the new name)
 * and statement abbreviations AMFI never uses. Do NOT add fund MERGERS here:
 * a merger converts units, so old unit counts × new-fund NAV is wrong
 * (e.g. Franklin India Equity Advantage → merged away; keep statement values).
 */
const MF_NAME_ALIASES: Array<{ pattern: RegExp; replacement: string }> = [
  // Renamed to "Canara Robeco Large and Mid Cap Fund" (SEBI recategorization).
  { pattern: /canara\s+rob(?:eco)?\s+emerg(?:ing)?\s+equit(?:ies|y)?/i, replacement: "Canara Robeco Large and Mid Cap Fund" },
  // Statement shorthand for "UTI - Master Equity Plan Unit Scheme".
  { pattern: /^uti\s*-?\s*mepus\b/i, replacement: "UTI Master Equity Plan Unit Scheme" },
  // Renamed to "Bandhan ELSS Tax Saver Fund" (was Bandhan/IDFC Tax Advantage ELSS).
  { pattern: /bandhan\s+tax\s+advt?\s*\(?\s*elss\s*\)?(\s+fund)?/i, replacement: "Bandhan ELSS Tax Saver Fund" },
  // Statement shorthand — the ETF's full AMFI name includes "50".
  { pattern: /nippon\s+india\s+etf\s+nifty\s+bees\b/i, replacement: "Nippon India ETF Nifty 50 BeES" },
];

function applyMfAliases(name: string): string {
  for (const { pattern, replacement } of MF_NAME_ALIASES) {
    if (pattern.test(name)) return name.replace(pattern, replacement + " ");
  }
  return name;
}

const MF_STOPWORDS = new Set(["fund", "plan", "scheme", "option", "opt", "the", "of", "an", "a", "and", "mutual", "cum", "payout", "reinvestment"]);

const PLAN_PAYOUT_TOKENS = ["direct", "regular", "growth", "idcw"];

export function normalizeMfName(raw: string): string[] {
  let s = raw.toLowerCase();
  // Expand statement shorthand before tokenizing.
  s = s.replace(/\(g\)/g, " growth ")
       .replace(/\(d\)/g, " idcw ")
       .replace(/\(dp\)/g, " direct ")
       .replace(/income distribution cum capital withdrawal/g, " idcw ")
       .replace(/[^a-z0-9]+/g, " ");
  const tokens: string[] = [];
  for (let t of s.split(" ")) {
    if (!t) continue;
    if (t === "reg" || t === "regular") t = "regular";
    else if (t === "dir") t = "direct";
    else if (t === "gr" || t === "gro") t = "growth";
    else if (t === "div" || t === "dividend") t = "idcw";
    if (MF_STOPWORDS.has(t)) continue;
    tokens.push(t);
  }
  // AMCs are inconsistent about "Flexi Cap" vs "Flexicap" — canonicalize the
  // two-token form to one token on BOTH sides so either spelling matches.
  for (let i = 0; i < tokens.length - 1; i++) {
    if (tokens[i] === "flexi" && tokens[i + 1] === "cap") tokens.splice(i, 2, "flexicap");
  }
  return Array.from(new Set(tokens));
}

/** true when every holding token matches a scheme token exactly or as a prefix (len ≥ 3). */
function tokensContained(holdingTokens: string[], schemeTokens: string[]): boolean {
  for (const ht of holdingTokens) {
    let ok = false;
    for (const st of schemeTokens) {
      if (st === ht || (ht.length >= 3 && st.startsWith(ht))) { ok = true; break; }
    }
    if (!ok) return false;
  }
  return true;
}

interface SchemeIndexEntry {
  code: string;
  tokens: string[];
  isDirect: boolean;
  isIdcw: boolean;
  nav: number;
  date: string;
}

/** Strict plan/payout agreement between a holding's tokens and a scheme entry. */
function planPayoutAgrees(hTokens: string[], e: { isDirect: boolean; isIdcw: boolean }): boolean {
  const wantsDirect = hTokens.includes("direct");
  const wantsRegular = hTokens.includes("regular");
  const wantsIdcw = hTokens.includes("idcw");
  const wantsGrowth = hTokens.includes("growth");
  // An explicit Direct/Regular on the statement must match; a statement with
  // neither is treated as Regular (Indian statements always say "Direct").
  if (wantsDirect && !e.isDirect) return false;
  if (!wantsDirect && e.isDirect) return false;
  if (wantsRegular && e.isDirect) return false;
  // Payout: growth vs IDCW must match; unspecified → growth only.
  if (wantsIdcw !== e.isIdcw) return false;
  if (wantsGrowth && e.isIdcw) return false;
  return true;
}

function matchByName(holdingName: string, index: SchemeIndexEntry[]): SchemeIndexEntry | null {
  const hTokens = normalizeMfName(applyMfAliases(holdingName));
  if (hTokens.length === 0) return null;
  // Plan/payout tokens are handled by dedicated flags; drop them from containment.
  const distinctive = hTokens.filter((t) => !PLAN_PAYOUT_TOKENS.includes(t));
  if (distinctive.length < 2) return null; // too generic to trust
  const candidates: SchemeIndexEntry[] = [];
  for (const e of index) {
    if (!planPayoutAgrees(hTokens, e)) continue;
    if (!tokensContained(distinctive, e.tokens)) continue;
    candidates.push(e);
  }
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];
  // Multiple candidates: prefer the most specific one — the scheme with the
  // fewest tokens NOT accounted for by the holding name ("HDFC Mid Cap"
  // must pick "HDFC Mid Cap Fund", not "HDFC Large and Mid Cap Fund").
  // Only accept a UNIQUE minimum; a tie stays ambiguous.
  const extraCount = (e: SchemeIndexEntry) =>
    e.tokens.filter((st) => !hTokens.some((ht) => st === ht || (ht.length >= 3 && st.startsWith(ht)))).length;
  let best: SchemeIndexEntry | null = null;
  let bestExtras = Infinity;
  let tie = false;
  for (const e of candidates) {
    const n = extraCount(e);
    if (n < bestExtras) { best = e; bestExtras = n; tie = false; }
    else if (n === bestExtras) tie = true;
  }
  return best && !tie ? best : null;
}

/** Test hook: run the name matcher against a miniature feed of [code, schemeName, nav]. */
export function __testMatchSchemes(
  holdingName: string,
  feed: Array<[code: string, name: string, nav: number]>,
): { code: string; nav: number } | null {
  const index: SchemeIndexEntry[] = feed.map(([code, name, nav]) => {
    const tokens = normalizeMfName(name);
    return { code, tokens, isDirect: tokens.includes("direct"), isIdcw: tokens.includes("idcw"), nav, date: "14-Aug-2026" };
  });
  const hit = matchByName(holdingName, index);
  return hit ? { code: hit.code, nav: hit.nav } : null;
}

/**
 * Build the overlay once per request and reuse it across portfolios.
 * Never throws — on AMFI failure returns an inactive overlay.
 */
export async function buildMfLiveNavOverlay(): Promise<MfLiveNavOverlay> {
  const isinIndex = new Map<string, LiveNavHit>();
  let amfiNavMap: Map<string, { nav: number; date: string }> = new Map();
  try {
    // This reads only the in-memory/persisted end-of-day snapshot. The
    // scheduled market-data job is the only caller that opts into AMFI I/O.
    amfiNavMap = await fetchAmfiCurrentNavs();
    amfiNavMap.forEach((entry: any, code: string) => {
      if (entry.isinGrowth && entry.isinGrowth !== "-") isinIndex.set(entry.isinGrowth.toUpperCase(), { nav: entry.nav, date: entry.date, schemeCode: code });
      if (entry.isinDiv && entry.isinDiv !== "-") isinIndex.set(entry.isinDiv.toUpperCase(), { nav: entry.nav, date: entry.date, schemeCode: code });
    });
  } catch {
    /* fall back to statement values */
  }
  if (amfiNavMap.size === 0) {
    return {
      active: false,
      cacheState: "empty",
      cacheUpdatedAt: null,
      refreshPending: false,
      lookup: () => null,
    };
  }

  // Name-match index over the full AMFI feed.
  const schemeIndex: SchemeIndexEntry[] = [];
  amfiNavMap.forEach((entry: any, code: string) => {
    const tokens = normalizeMfName(entry.schemeName || "");
    if (tokens.length === 0) return;
    schemeIndex.push({
      code,
      tokens,
      isDirect: tokens.includes("direct"),
      isIdcw: tokens.includes("idcw"),
      nav: entry.nav,
      date: entry.date,
    });
  });
  const nameMatchCache = new Map<string, SchemeIndexEntry | null>();

  // Fallback match: company name → stored scheme code (populated by MF Research).
  let schemeCodeByName: Map<string, string> | null = null;
  try {
    const [allCompanies, allMfData] = await Promise.all([
      storage.getCompanies(),
      storage.getAllMutualFundData(),
    ]);
    const codeByCompanyId = new Map<string, string>();
    for (const d of allMfData) {
      if (d.schemeCode && /^\d+$/.test(d.schemeCode)) codeByCompanyId.set(d.companyId, d.schemeCode);
    }
    schemeCodeByName = new Map();
    for (const c of allCompanies) {
      const code = codeByCompanyId.get(c.id);
      if (code) schemeCodeByName.set(c.name.toLowerCase().trim(), code);
    }
  } catch {
    schemeCodeByName = null;
  }

  return {
    active: true,
    cacheState: "fresh",
    cacheUpdatedAt: null,
    refreshPending: false,
    lookup(h) {
      const units = typeof h.quantity === "number" && h.quantity > 0 ? h.quantity : null;
      if (!units) return null;
      const usableHit = (hit: LiveNavHit | null): LiveNavHit | null => {
        if (!hit || !Number.isFinite(hit.nav) || hit.nav <= 0) return null;
        const navDate = amfiDateToIso(hit.date);
        if (!navDate || Date.parse(`${navDate}T00:00:00.000Z`) > Date.now()) return null;
        const evidenceDate = statementDate(h);
        return evidenceDate && navDate < evidenceDate ? null : hit;
      };
      const isin: string | undefined = h.isin || (h.rawRowJson as any)?.isin || h.ticker || undefined;
      if (isin && /^INF/i.test(isin)) {
        const hit = isinIndex.get(isin.toUpperCase());
        if (hit) return usableHit(hit);
      }
      if (!h.companyName) return null;
      const key = h.companyName.toLowerCase().trim();
      let named: SchemeIndexEntry | null;
      if (nameMatchCache.has(key)) named = nameMatchCache.get(key)!;
      else {
        named = matchByName(h.companyName, schemeIndex);
        nameMatchCache.set(key, named);
      }
      const curatedCode = schemeCodeByName?.get(key);
      if (curatedCode) {
        const entry: any = amfiNavMap.get(curatedCode);
        if (entry) {
          // A curated code is only trusted when it survives the SAME strict
          // rules as name matching — a wrong mapping (e.g. "Equity Advantage"
          // code pointing at "Equity Savings", or Direct mapped to Regular)
          // must NOT reprice: a stale value beats a wrong fund's NAV.
            if (named && named.code === curatedCode) return usableHit({ nav: entry.nav, date: entry.date, schemeCode: curatedCode });
          const hTokens = normalizeMfName(applyMfAliases(h.companyName));
          const distinctive = hTokens.filter((t) => !PLAN_PAYOUT_TOKENS.includes(t));
          const sTokens = normalizeMfName(entry.schemeName || "");
          const sEntry = { isDirect: sTokens.includes("direct"), isIdcw: sTokens.includes("idcw") };
          const schemeExtras = sTokens.filter((st) =>
            !PLAN_PAYOUT_TOKENS.includes(st) &&
            !hTokens.some((ht) => st === ht || (ht.length >= 3 && st.startsWith(ht))));
          if (distinctive.length > 0 &&
              planPayoutAgrees(hTokens, sEntry) &&
              tokensContained(distinctive, sTokens) &&
              schemeExtras.length === 0) {
              return usableHit({ nav: entry.nav, date: entry.date, schemeCode: curatedCode });
          }
        }
      }
      // Unambiguous scheme-name match against the AMFI feed.
        return named ? usableHit({ nav: named.nav, date: named.date, schemeCode: named.code }) : null;
    },
  };
}

export interface LiveDeltaResult {
  /** Sum of (units × liveNAV − stored currentValue) across matched holdings. */
  delta: number;
  eligibleHoldings: number;
  pricedLive: number;
  latestNavDate: string | null;
}

/**
 * Live repricing delta for a set of holdings: add to a snapshot-based total so
 * partially-matched portfolios keep snapshot residuals. Optionally mutates
 * each matched holding's currentValue/marketPrice in place (mirrors the
 * dashboard's live-equity behavior so downstream breakdowns stay consistent).
 * A caller may supply a ledger-backed qualifier for a closed residual; only
 * that explicit approval can zero its units/value and subtract its snapshot
 * contribution.
 */
export function computeMfLiveDelta(
  overlay: MfLiveNavOverlay,
  holdings: any[],
  opts: {
    mutateHoldings?: boolean;
    portfolioCurrency?: string | null;
    now?: Date;
    qualifyRoundoff?: (holding: any, currentValue: number | null) => {
      savedUnits: number;
      savedValue: number;
      savedPurchaseValue: number;
      ledgerUnits: number;
      terminalDate: string;
    } | null;
  } = {},
): LiveDeltaResult {
  let delta = 0;
  let eligibleHoldings = holdings.filter((h) => typeof h.quantity === "number" && h.quantity > 0).length;
  let pricedLive = 0;
  let latestNavDate: string | null = null;
  const now = opts.now ?? new Date();
  const expectedDate = expectedAmfiDate(now);
  const applyRoundoff = (holding: any, currentValue: number | null): boolean => {
    if (!opts.mutateHoldings) return false;
    const roundoff = opts.qualifyRoundoff?.(holding, currentValue);
    if (!roundoff) return false;
    const storedValue = typeof holding.currentValue === "number" && Number.isFinite(holding.currentValue)
      ? holding.currentValue
      : 0;
    delta -= storedValue;
    if (typeof holding.quantity === "number" && holding.quantity > 0) eligibleHoldings--;
    holding.statementCurrentValue = storedValue;
    holding.quantity = 0;
    holding.purchaseValue = 0;
    holding.currentValue = 0;
    holding.currentValueInr = 0;
    holding.nativeCurrentValue = 0;
    holding.gainValue = 0;
    holding.gainPct = null;
    holding.roundoff = roundoff;
    holding.valuation = buildValuationMark({
      value: 0,
      currency: "INR",
      asOfDate: roundoff.terminalDate,
      source: "statement",
      expectedDate: null,
      reason: null,
    }, now);
    return true;
  };
  // Even an inactive feed gets an explicit statement/manual mark.  Consumers
  // can then distinguish "no live NAV" from a zero or silently undated value.
  for (const h of holdings) h.valuation = statementMark(h, now, expectedDate);
  if (!overlay.active) {
    for (const h of holdings) applyRoundoff(h, h.currentValue ?? null);
    return { delta, eligibleHoldings, pricedLive, latestNavDate };
  }
  // AMFI publishes Indian mutual-fund NAVs in INR. Never apply that price to
  // a foreign-currency portfolio and then run it through FX conversion.
  if ((opts.portfolioCurrency || "INR").toUpperCase() !== "INR") {
    return { delta, eligibleHoldings, pricedLive, latestNavDate };
  }
  for (const h of holdings) {
    const hit = overlay.lookup(h);
    if (!hit) {
      applyRoundoff(h, h.currentValue ?? null);
      continue;
    }
    const navDate = amfiDateToIso(hit.date);
    const navTime = navDate ? Date.parse(`${navDate}T00:00:00.000Z`) : NaN;
    const statementAsOf = statementDate(h);
    const validNav = Number.isFinite(hit.nav) && hit.nav > 0
      && !!navDate && Number.isFinite(navTime) && navTime <= now.getTime();
    // A NAV from before a dated statement is not an improvement.  In
    // particular, never replace a corrected/fresher statement row with an
    // older feed date.
    if (!validNav || (statementAsOf != null && navDate < statementAsOf)) {
      applyRoundoff(h, h.currentValue ?? null);
      continue;
    }
    const liveValue = h.quantity * hit.nav;
    const storedValue = typeof h.currentValue === "number" && Number.isFinite(h.currentValue)
      ? h.currentValue
      : 0;
    if (applyRoundoff(h, liveValue)) continue;
    delta += liveValue - storedValue;
    pricedLive++;
    if (!latestNavDate || parseAmfiDate(hit.date) > parseAmfiDate(latestNavDate)) latestNavDate = hit.date;
    h.valuation = buildValuationMark({
      value: liveValue,
      currency: "INR",
      asOfDate: navDate,
      source: "nav",
      expectedDate: !isAmfiNavDateStale(hit.date, now) ? navDate : expectedDate,
      reason: null,
    }, now);
    if (opts.mutateHoldings) {
      h.statementCurrentValue ??= storedValue;
      h.currentValue = Math.round(liveValue * 100) / 100;
      h.marketPrice = hit.nav;
    }
  }
  return { delta, eligibleHoldings, pricedLive, latestNavDate };
}

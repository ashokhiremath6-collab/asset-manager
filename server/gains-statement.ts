/**
 * Pure TypeScript helpers for the Historical Gains Statement feature.
 *
 * Responsibilities:
 *  - Strict ISO date validation and drift-free date arithmetic
 *  - Indian Financial Year (Apr 1–Mar 31) label and boundary computation
 *  - Period preset bounds (current_fy [FY-to-date], last_1_year, specific FY, custom)
 *  - Snapshot as-of parsing (ISO and dd-MMM-yyyy) and selection by boundary
 *  - Realized SELL / reversal aggregation by currency and holding
 *  - Merging opening/closing unrealized maps into change and total-period-gain maps
 *
 * No I/O, no DB calls — every function is pure and testable in isolation.
 */

// ─── Types ────────────────────────────────────────────────────────────────────

/** Inclusive ISO-date range [start, end]. */
export interface DateRange {
  start: string; // YYYY-MM-DD
  end: string;   // YYYY-MM-DD
}

/** Label + bounds for an Indian Financial Year. */
export interface IndianFY {
  label: string; // e.g. "FY 2024-25"
  start: string; // YYYY-MM-DD  (Apr 1)
  end: string;   // YYYY-MM-DD  (Mar 31)
}

/** Period preset identifier. */
export type PeriodPreset =
  | { kind: "current_fy" }
  | { kind: "last_1_year" }
  | { kind: "specific_fy"; fyStartYear: number } // fyStartYear = calendar year of Apr 1
  | { kind: "custom"; start: string; end: string };

/**
 * Minimal snapshot shape the helper needs. Callers supply rows from the DB;
 * only asOfDate and createdAt are required here.
 */
export interface SnapshotLike {
  id: string;
  asOfDate: string;            // raw text from DB — ISO or dd-MMM-yyyy
  createdAt: Date | string;    // Date object or ISO string
  totalValue?: number | null;
}

/**
 * A single trade-transaction row (SELL or reversal) used for realized-gain
 * aggregation. Mirrors the fields from schema.ts that the gains helper needs.
 */
export interface TradeTxnLike {
  id: string;
  action: string;                          // "BUY" | "SELL"
  name: string;
  ticker?: string | null;
  isin?: string | null;
  currency?: string | null;
  quantity: number;
  realizedGain?: number | null;            // non-null on SELL rows
  tradeDate: string;                       // ISO YYYY-MM-DD
  reversalOfTransactionId?: string | null; // non-null on reversal rows
}

/** Per-holding realized-gain accumulation. */
export interface HoldingGains {
  name: string;
  ticker: string | null;
  isin: string | null;
  sellCount: number;          // number of SELL events (reversals decrement this)
  realizedGain: number;       // net realized gain (INR or foreign CCY)
}

/** Aggregated realized gains keyed by currency, then by holdingKey. */
export type RealizedGainsByCurrency = Map<string, Map<string, HoldingGains>>;

/**
 * Per-currency unrealized snapshot total — null means the snapshot exists but
 * does not report a value for that currency (unavailable).
 */
export type UnrealizedByCurrency = Map<string, number | null>;

/** Merged unrealized-change result for a period. */
export interface UnrealizedChangeByCurrency {
  opening: number | null;
  closing: number | null;
  /** closing - opening; null when either leg is null. */
  change: number | null;
}

/** Full period gain (realized + unrealized change) by currency. */
export interface PeriodGainByCurrency {
  realizedGain: number;
  unrealizedChange: number | null;
  /** realizedGain + unrealizedChange; null when unrealizedChange is null. */
  totalGain: number | null;
}

// ─── Date Validation ─────────────────────────────────────────────────────────

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Returns true iff the string is a strict ISO calendar date (YYYY-MM-DD)
 * with a real calendar day (e.g. rejects 2023-02-30).
 */
export function isValidIso(s: string): boolean {
  if (!ISO_RE.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(`${s}T00:00:00Z`);
  return (
    !isNaN(dt.getTime()) &&
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === m &&
    dt.getUTCDate() === d
  );
}

/**
 * Add `n` calendar days to an ISO date string without any timezone drift.
 * Works for negative `n` (subtraction). Throws on invalid input.
 */
export function addDaysIso(iso: string, n: number): string {
  if (!isValidIso(iso)) throw new Error(`addDaysIso: invalid ISO date "${iso}"`);
  const [y, m, d] = iso.split("-").map(Number);
  // Use UTC Date to avoid DST/offset problems.
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

// ─── Indian FY Helpers ───────────────────────────────────────────────────────

/**
 * Return the Indian FY label and bounds for the FY whose April 1 falls in
 * `fyStartYear`. E.g. fyStartYear=2024 → "FY 2024-25", Apr 1 2024 – Mar 31 2025.
 */
export function indianFyFromStartYear(fyStartYear: number): IndianFY {
  const y = fyStartYear;
  const shortNext = String(y + 1).slice(-2);
  return {
    label: `FY ${y}-${shortNext}`,
    start: `${y}-04-01`,
    end: `${y + 1}-03-31`,
  };
}

/**
 * Given a today date (ISO), return the current Indian FY start year.
 * Apr 1 onwards → current year's FY; Jan–Mar → previous year's FY.
 */
export function currentIndianFyStartYear(todayIso: string): number {
  if (!isValidIso(todayIso)) throw new Error(`currentIndianFyStartYear: invalid date "${todayIso}"`);
  const [y, m] = todayIso.split("-").map(Number);
  // Months 4–12 (Apr–Dec) belong to the FY starting that year.
  // Months 1–3 (Jan–Mar) belong to the FY starting the previous year.
  return m >= 4 ? y : y - 1;
}

/**
 * Return the current Indian FY label and bounds for a given today date.
 */
export function currentIndianFy(todayIso: string): IndianFY {
  return indianFyFromStartYear(currentIndianFyStartYear(todayIso));
}

// ─── Period Preset Bounds ─────────────────────────────────────────────────────

/**
 * Compute the [start, end] ISO date range for the given period preset.
 * `todayIso` is required for current_fy and last_1_year presets.
 *
 * current_fy is FY-to-date: it starts on the FY's Apr 1 and ends on todayIso
 * (not on the future Mar 31), so only data through today is requested.
 *
 * Throws if start > end (invalid custom range) or input dates are invalid.
 */
export function periodPresetBounds(preset: PeriodPreset, todayIso: string): DateRange {
  if (!isValidIso(todayIso)) throw new Error(`periodPresetBounds: invalid todayIso "${todayIso}"`);

  switch (preset.kind) {
    case "current_fy": {
      const fy = currentIndianFy(todayIso);
      // FY-to-date: start = Apr 1 of the current FY, end = today.
      return { start: fy.start, end: todayIso };
    }
    case "last_1_year": {
      // last_1_year: from (today − 365 days) inclusive to today inclusive.
      const start = addDaysIso(todayIso, -365);
      return { start, end: todayIso };
    }
    case "specific_fy": {
      const fy = indianFyFromStartYear(preset.fyStartYear);
      return { start: fy.start, end: fy.end };
    }
    case "custom": {
      if (!isValidIso(preset.start)) throw new Error(`periodPresetBounds: invalid custom start "${preset.start}"`);
      if (!isValidIso(preset.end)) throw new Error(`periodPresetBounds: invalid custom end "${preset.end}"`);
      if (preset.start > preset.end) throw new Error(`periodPresetBounds: start "${preset.start}" is after end "${preset.end}"`);
      return { start: preset.start, end: preset.end };
    }
  }
}

// ─── Snapshot As-Of Parsing ───────────────────────────────────────────────────

const DD_MMM_YYYY_RE = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/;
const MONTH_MAP: Record<string, string> = {
  jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
  jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
};

/**
 * Parse a snapshot's asOfDate field to a canonical ISO date string.
 * Accepts YYYY-MM-DD and dd-MMM-yyyy. Returns null for anything else.
 */
export function parseSnapshotAsOf(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (ISO_RE.test(s)) return isValidIso(s) ? s : null;
  const m = DD_MMM_YYYY_RE.exec(s);
  if (!m) return null;
  const mm = MONTH_MAP[m[2].toLowerCase()];
  if (!mm) return null;
  const iso = `${m[3]}-${mm}-${m[1].padStart(2, "0")}`;
  return isValidIso(iso) ? iso : null;
}

/**
 * From a list of snapshots, select the latest one whose parsed asOfDate is
 * ≤ `boundaryIso`. When multiple snapshots share the same asOfDate, pick the
 * one with the latest `createdAt` (most recently uploaded). Returns null when
 * no qualifying snapshot exists.
 */
export function selectSnapshotOnOrBefore<T extends SnapshotLike>(
  snapshots: T[],
  boundaryIso: string,
): T | null {
  if (!isValidIso(boundaryIso)) throw new Error(`selectSnapshotOnOrBefore: invalid boundary "${boundaryIso}"`);

  let best: T | null = null;
  let bestAsOf = "";
  let bestCreatedAt = 0;

  for (const snap of snapshots) {
    const asOf = parseSnapshotAsOf(snap.asOfDate);
    if (!asOf || asOf > boundaryIso) continue;

    const createdMs =
      snap.createdAt instanceof Date
        ? snap.createdAt.getTime()
        : new Date(snap.createdAt).getTime();

    if (
      best === null ||
      asOf > bestAsOf ||
      (asOf === bestAsOf && createdMs > bestCreatedAt)
    ) {
      best = snap;
      bestAsOf = asOf;
      bestCreatedAt = createdMs;
    }
  }

  return best;
}

// ─── Realized-Gain Aggregation ────────────────────────────────────────────────

/** Stable key for a holding within a currency bucket. */
function holdingKey(tx: TradeTxnLike): string {
  // Prefer ISIN → ticker → name for deduplication stability.
  return tx.isin ?? tx.ticker ?? tx.name;
}

/**
 * Aggregate realized gains for SELL transactions (and their reversals) within
 * an inclusive ISO date range [rangeStart, rangeEnd].
 *
 * Rules:
 *  - A row participates when EITHER:
 *      (a) action === "SELL"  (forward sell), OR
 *      (b) reversalOfTransactionId is non-null AND realizedGain is non-null
 *          (an appended BUY reversal row that carries a signed realizedGain to
 *          net out the original sell — as used by the contract-note undo path).
 *    Plain BUY rows with no reversalOfTransactionId and no realizedGain are
 *    always excluded.
 *  - A reversal row decrements sellCount by 1 and adds its signed realizedGain
 *    (typically negative) to net out the original.
 *  - Rows outside [rangeStart, rangeEnd] are ignored.
 *  - Results are grouped by currency (defaulting to "INR"), then by holdingKey.
 *
 * Throws when rangeStart > rangeEnd.
 */
export function aggregateRealizedGains(
  transactions: TradeTxnLike[],
  rangeStart: string,
  rangeEnd: string,
): RealizedGainsByCurrency {
  if (!isValidIso(rangeStart)) throw new Error(`aggregateRealizedGains: invalid rangeStart "${rangeStart}"`);
  if (!isValidIso(rangeEnd)) throw new Error(`aggregateRealizedGains: invalid rangeEnd "${rangeEnd}"`);
  if (rangeStart > rangeEnd) throw new Error(`aggregateRealizedGains: start "${rangeStart}" is after end "${rangeEnd}"`);

  const result: RealizedGainsByCurrency = new Map();

  for (const tx of transactions) {
    const isReversal = !!tx.reversalOfTransactionId;
    // Include forward SELLs, and reversal rows (any action) that carry a
    // non-null realizedGain to net out the original sell.
    const participates =
      tx.action === "SELL" || (isReversal && tx.realizedGain != null);
    if (!participates) continue;
    if (tx.tradeDate < rangeStart || tx.tradeDate > rangeEnd) continue;

    const currency = (tx.currency || "INR").trim().toUpperCase() || "INR";
    const key = holdingKey(tx);
    const gain = tx.realizedGain ?? 0;

    if (!result.has(currency)) result.set(currency, new Map());
    const byHolding = result.get(currency)!;

    if (!byHolding.has(key)) {
      byHolding.set(key, {
        name: tx.name,
        ticker: tx.ticker ?? null,
        isin: tx.isin ?? null,
        sellCount: 0,
        realizedGain: 0,
      });
    }

    const entry = byHolding.get(key)!;
    entry.realizedGain += gain;
    entry.sellCount += isReversal ? -1 : 1;
  }

  return result;
}

// ─── Unrealized Change Merging ────────────────────────────────────────────────

/**
 * Merge opening and closing unrealized-value maps into per-currency change
 * and total-period-gain maps.
 *
 * - `opening` and `closing` map currency → total unrealized value (or null
 *   when the snapshot exists but does not report a value for that currency).
 * - `realizedByCurrency` provides the realized gain for each currency (from
 *   aggregateRealizedGains). Currencies absent from this map have 0 realized gain.
 * - All currencies present in opening, closing, OR realizedByCurrency are
 *   included in the output, so realized gains remain visible even when no
 *   opening/closing valuation exists for that currency (both legs treated as null).
 *
 * Returns two maps:
 *  - `unrealizedChange`: per currency → { opening, closing, change }
 *  - `totalPeriodGain`:  per currency → { realizedGain, unrealizedChange, totalGain }
 */
export function mergeUnrealizedChange(
  opening: UnrealizedByCurrency,
  closing: UnrealizedByCurrency,
  realizedByCurrency: RealizedGainsByCurrency,
): {
  unrealizedChange: Map<string, UnrealizedChangeByCurrency>;
  totalPeriodGain: Map<string, PeriodGainByCurrency>;
} {
  const allCurrencies = new Set([
    ...Array.from(opening.keys()),
    ...Array.from(closing.keys()),
    ...Array.from(realizedByCurrency.keys()),
  ]);

  const unrealizedChange = new Map<string, UnrealizedChangeByCurrency>();
  const totalPeriodGain = new Map<string, PeriodGainByCurrency>();

  for (const currency of Array.from(allCurrencies)) {
    const open = opening.has(currency) ? opening.get(currency)! : null;
    const close = closing.has(currency) ? closing.get(currency)! : null;
    const change =
      open !== null && close !== null ? close - open : null;

    unrealizedChange.set(currency, { opening: open, closing: close, change });

    // Sum realized gain for this currency.
    const holdingMap = realizedByCurrency.get(currency);
    let realized = 0;
    if (holdingMap) {
      holdingMap.forEach((holding) => { realized += holding.realizedGain; });
    }

    const totalGain = change !== null ? realized + change : null;
    totalPeriodGain.set(currency, {
      realizedGain: realized,
      unrealizedChange: change,
      totalGain,
    });
  }

  return { unrealizedChange, totalPeriodGain };
}

import { normalizeDateToIso } from "./xirr";
import { normalizeDbsAccountId, normalizeDbsIsin, normalizeDbsSecurityCode } from "./dbs-statement-identifiers";

type Position = {
  id?: string;
  entityId?: string | null;
  accountId?: string | null;
  isin?: string | null;
  purchaseDate?: string | null;
  rawRowJson?: any;
  currency?: string | null;
};

/** Explicitly approved date-only associations for identifier-less legacy rows.
 * These are not transaction links and must never feed cost or XIRR calculations.
 */
export function reviewedLrsDisplayPurchaseDate(
  tenantId: string, position: Position, sources: Position[], valuationDate?: string | null,
): string | null {
  if (tenantId !== "e873be72-912d-4be9-adb8-79667d3b0c55" || position.purchaseDate) return null;
  const inScope = (row: Position) => row.entityId === "385d6231-c13c-476c-85b1-5e5035137e62"
    && normalizeDbsAccountId(row.accountId) === "S-392549-0"
    && String(row.rawRowJson?.nativeCurrency || row.rawRowJson?.investmentCurrency
      || row.currency || "").toUpperCase() === "USD";
  if (!inScope(position)) return null;
  const code = normalizeDbsSecurityCode(position.rawRowJson?.securityCode);
  const approved = [
    { sourceId: "a87864ae-ef79-4b02-b94e-405ce70697d4", date: "2025-10-09",
      codes: ["OMGSAAU ID(USD)"] },
    { sourceId: "2480a59e-14a3-4a9e-aeb4-20e0c99dbe4c", date: "2026-02-12",
      codes: ["PICPGPU SW(C)", "PICPGPU SW(USD)"] },
  ].find(review => code != null && review.codes.includes(code));
  if (!approved) return null;
  const source = sources.find(row => row.id === approved.sourceId);
  if (!source || !inScope(source) || normalizeDateToIso(source.purchaseDate) !== approved.date) return null;
  const end = normalizeDateToIso(valuationDate);
  return end && approved.date > end ? null : approved.date;
}

// Never associate dates by company name, masked account, or security alone.
function identity(row: Position): string | null {
  const owner = row.entityId;
  const account = normalizeDbsAccountId(row.accountId);
  const printed = row.isin || row.rawRowJson?.ISIN || row.rawRowJson?.isin
    || row.rawRowJson?.securityCode;
  const security = normalizeDbsIsin(printed) || normalizeDbsSecurityCode(printed);
  return owner && account && security ? JSON.stringify([owner, account, security]) : null;
}

/** Date-only continuity. Does not relink trades or supply an XIRR cash flow. */
export function buildLrsPurchaseDateLookup(
  positions: Position[],
  history: Map<string, Array<{ action?: string | null; tradeDate?: string | null; quantity?: unknown }>>,
): (position: Position, valuationDate?: string | null) => string | null {
  const dates = new Map<string, { saved: Set<string>; buys: Set<string> }>();
  for (const position of positions) {
    const key = identity(position);
    if (!key) continue;
    const entry = dates.get(key) || { saved: new Set<string>(), buys: new Set<string>() };
    const saved = normalizeDateToIso(position.purchaseDate);
    if (saved) entry.saved.add(saved);
    for (const row of history.get(position.id || "") || []) {
      if (!["BUY", "SUBSCRIPTION"].includes(row.action || "") || !(Number(row.quantity) > 0)) continue;
      const date = normalizeDateToIso(row.tradeDate);
      if (date) entry.buys.add(date);
    }
    dates.set(key, entry);
  }
  return (position, valuationDate) => {
    const key = identity(position);
    const entry = key ? dates.get(key) : null;
    if (!entry) return null;
    const end = normalizeDateToIso(valuationDate);
    const eligible = (values: Set<string>) => [...values].filter(date => !end || date <= end).sort();
    const saved = eligible(entry.saved);
    // Conflicting saved dates are not silently resolved by choosing an older one.
    if (saved.length > 1) return null;
    return saved[0] || eligible(entry.buys)[0] || null;
  };
}

/** Final display pass: dated older statement rows can supply a blank newer row.
 * No names are matched, and no transaction, value or return is changed.
 */
export function applyLrsDisplayPurchaseDates<T extends Position & {
  asOfDate?: string | null; valuation?: { asOfDate?: string | null };
}>(rows: T[]): T[] {
  const lookup = buildLrsPurchaseDateLookup(rows, new Map());
  return rows.map(row => {
    if (row.purchaseDate) return row;
    const date = lookup(row, row.valuation?.asOfDate || row.asOfDate);
    return date ? { ...row, purchaseDate: date } : row;
  });
}

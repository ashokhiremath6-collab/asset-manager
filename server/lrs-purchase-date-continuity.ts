import { normalizeDateToIso } from "./xirr";
import { normalizeDbsAccountId, normalizeDbsIsin, normalizeDbsSecurityCode } from "./dbs-statement-identifiers";

type Position = {
  id?: string;
  entityId?: string | null;
  accountId?: string | null;
  isin?: string | null;
  purchaseDate?: string | null;
  rawRowJson?: any;
};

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

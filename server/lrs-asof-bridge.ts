import type { PeriodInvestmentRow } from "@shared/period-report";
import { parseSnapshotAsOf } from "./gains-statement";

type Portfolio = { id: string; name: string; entityId?: string | null };
type Snapshot = {
  id: string; portfolioId?: string | null; asOfDate: string;
  sourceName?: string | null; createdAt: Date | string;
};
type Holding = {
  id?: string | null; companyName: string; quantity: number; currentValue?: number | null;
  currency?: string | null; ticker?: string | null; isin?: string | null;
  accountId?: string | null; rawRowJson?: unknown;
};
type Price = { marketValue: number; priceDate: string };
type Position = {
  name: string; currency: string; value: number | null; priceDate: string;
  statementDate: string; estimated: boolean; accountId: string | null;
};
type Boundary = { statementDate: string | null; positions: Map<string, Position>;
  reasons: string[] };

const dbsSource = (source: string | null | undefined) =>
  source?.startsWith("DBS Investment Statement:") === true;
const finite = (value: unknown): number | null =>
  value != null && Number.isFinite(Number(value)) ? Number(value) : null;

function holdingIdentity(holding: Holding, currency: string): string {
  const raw = holding.rawRowJson && typeof holding.rawRowJson === "object"
    ? holding.rawRowJson as Record<string, unknown> : {};
  if (/\bcash\b/i.test(String(raw.statementClassification || "")) ||
      /\bcash\b/i.test(holding.companyName)) {
    return `cash:${holding.accountId || holding.companyName}:${currency}`.toUpperCase();
  }
  const isin = String(raw.ISIN || holding.isin || "").trim().toUpperCase();
  if (/^[A-Z]{2}[A-Z0-9]{10}$/.test(isin)) return `isin:${isin}`;
  const code = String(raw.securityCode || holding.ticker || "").trim().toUpperCase();
  if (code) return `code:${code}`;
  return `name:${holding.companyName.trim().toUpperCase().replace(/\s+/g, " ")}:${currency}:${holding.accountId || ""}`;
}

function latestSnapshot(snapshots: readonly Snapshot[], portfolioId: string, date: string): [string, Snapshot] | null {
  const candidates = snapshots.flatMap(snapshot => {
    if (snapshot.portfolioId !== portfolioId || !dbsSource(snapshot.sourceName)) return [];
    const asOf = parseSnapshotAsOf(snapshot.asOfDate);
    return asOf && asOf <= date ? [[asOf, snapshot] as [string, Snapshot]] : [];
  }).sort(([dateA, snapshotA], [dateB, snapshotB]) =>
    dateB.localeCompare(dateA) ||
    new Date(snapshotB.createdAt).getTime() - new Date(snapshotA.createdAt).getTime());
  return candidates[0] || null;
}

/**
 * A DBS portfolio's latest uploaded statement fixes its positions until the
 * next statement for that portfolio. Reprice each holding on the requested
 * day when a public dated quote exists; otherwise carry its native statement
 * mark. FX is always looked up for the requested day by the INR bridge.
 */
export async function buildLrsAsOfBridge(input: {
  portfolios: readonly Portfolio[]; snapshots: readonly Snapshot[];
  from: string; to: string;
  getHoldings: (snapshotId: string) => Promise<readonly Holding[]>;
  valueHolding?: (portfolio: Portfolio, holding: Holding, date: string) => Promise<Price | null>;
}): Promise<{ investments: PeriodInvestmentRow[]; portfolioIds: string[] }> {
  const portfolios = input.portfolios.filter(portfolio =>
    input.snapshots.some(snapshot => snapshot.portfolioId === portfolio.id && dbsSource(snapshot.sourceName)));
  const holdingsCache = new Map<string, Promise<readonly Holding[]>>();
  const holdingsFor = (id: string) => {
    if (!holdingsCache.has(id)) holdingsCache.set(id, input.getHoldings(id));
    return holdingsCache.get(id)!;
  };
  const investments: PeriodInvestmentRow[] = [];
  for (const portfolio of portfolios) {
    const boundary = async (date: string): Promise<Boundary> => {
      const latest = latestSnapshot(input.snapshots, portfolio.id, date);
      const positions = new Map<string, Position>();
      const reasons: string[] = [];
      if (!latest) {
        // Another section of this owner's already uploaded DBS statement
        // establishes the owner-level starting inventory. A section first
        // appearing later has no positions in that earlier inventory.
        if (portfolios.some(other => other.entityId === portfolio.entityId &&
          other.id !== portfolio.id && latestSnapshot(input.snapshots, other.id, date))) {
          return { statementDate: date, positions, reasons };
        }
        reasons.push(`${portfolio.name}: no uploaded statement on or before ${date}`);
        return { statementDate: null, positions, reasons };
      }
      const [statementDate, snapshot] = latest;
      const holdings = await holdingsFor(snapshot.id);
      await Promise.all(holdings.map(async holding => {
        const raw = holding.rawRowJson && typeof holding.rawRowJson === "object"
          ? holding.rawRowJson as Record<string, unknown> : {};
        // Stored DBS display amounts were converted to INR at import. The
        // preserved native mark, not that converted amount, is the fallback.
        const currency = String(raw.nativeCurrency || "").trim().toUpperCase();
        const native = finite(raw.nativeCurrentValue) ??
          (currency === "INR" ? finite(holding.currentValue) : null);
        if (!currency || native == null) {
          reasons.push(`${holding.companyName}: native statement value or currency is missing`);
          return;
        }
        const key = holdingIdentity(holding, currency);
        let quote: Price | null = null;
        if (input.valueHolding && finite(holding.quantity) != null && holding.quantity > 0) {
          try {
            quote = await input.valueHolding(portfolio, holding, date);
          } catch {
            // The saved statement remains the selected price fallback.
          }
        }
        const useQuote = quote && Number.isFinite(quote.marketValue) &&
          quote.marketValue >= 0 && quote.priceDate >= statementDate && quote.priceDate <= date;
        const value = useQuote ? quote!.marketValue : native;
        const priceDate = useQuote ? quote!.priceDate : statementDate;
        const previous = positions.get(key);
        if (previous && previous.currency !== currency) {
          reasons.push(`${holding.companyName}: mixed currencies for the same statement identity`);
          return;
        }
        positions.set(key, {
          name: holding.companyName, currency, value: (previous?.value || 0) + value,
          priceDate: previous && previous.priceDate < priceDate ? previous.priceDate : priceDate,
          statementDate, estimated: !!previous?.estimated || priceDate !== date,
          accountId: holding.accountId || null,
        });
      }));
      return { statementDate, positions, reasons };
    };
    const [opening, closing] = await Promise.all([boundary(input.from), boundary(input.to)]);
    const keys = new Set([...opening.positions.keys(), ...closing.positions.keys()]);
    if (!keys.size && (opening.reasons.length || closing.reasons.length))
      keys.add(`section:${portfolio.id}`);
    for (const key of keys) {
      // An absent holding on a newer statement for the *same portfolio* has a
      // zero balance on that statement. Before the first statement it is unknown.
      const start = opening.positions.get(key) || (opening.statementDate && !opening.reasons.length
        ? { value: 0, currency: closing.positions.get(key)?.currency || "INR",
          name: closing.positions.get(key)?.name || portfolio.name, priceDate: opening.statementDate,
          statementDate: opening.statementDate, estimated: false, accountId: null } : null);
      const end = closing.positions.get(key) || (closing.statementDate && !closing.reasons.length
        ? { value: 0, currency: opening.positions.get(key)?.currency || "INR",
          name: opening.positions.get(key)?.name || portfolio.name, priceDate: closing.statementDate,
          statementDate: closing.statementDate, estimated: false, accountId: null } : null);
      const reasons = [...opening.reasons, ...closing.reasons];
      if (start && end && start.currency !== end.currency)
        reasons.push(`${key}: holding currency changed between statements`);
      const startValue = !opening.reasons.length && start ? start.value : null;
      const endValue = !closing.reasons.length && end ? end.value : null;
      investments.push({
        key: `dbs-asof:${portfolio.id}:${key}`,
        name: start?.name || end?.name || portfolio.name,
        assetClass: "FOREIGN_STOCKS",
        currency: start?.currency || end?.currency || "INR",
        entityId: portfolio.entityId || null, entityName: null,
        accountId: portfolio.id, accountName: portfolio.name,
        status: startValue != null && endValue != null && !reasons.length ? "ok" : "unavailable",
        reasons: [...new Set(reasons)],
        startValue, endValue,
        startValuationDate: startValue != null ? start!.priceDate : null,
        endValuationDate: endValue != null ? end!.priceDate : null,
        startPositionDate: startValue != null ? start!.statementDate : null,
        endPositionDate: endValue != null ? end!.statementDate : null,
        startFxDate: startValue != null ? input.from : null,
        endFxDate: endValue != null ? input.to : null,
        boundaryValuesIndependent: true,
        valuationEstimated: !!(start?.estimated || end?.estimated),
        invested: 0, withdrawn: 0, gain: null, irrPct: null, flows: [],
      });
    }
  }
  // A section reclassification can retain the same security. At each date,
  // only its newest statement owns the position, not both old and new sections.
  const ownerSecurity = new Map<string, PeriodInvestmentRow[]>();
  for (const row of investments) {
    const security = row.key.split(":").slice(2).join(":");
    if (security.startsWith("section:") || security.startsWith("cash:")) continue;
    const key = `${row.entityId || ""}:${security}`;
    const candidates = ownerSecurity.get(key) || [];
    candidates.push(row);
    ownerSecurity.set(key, candidates);
  }
  for (const candidates of ownerSecurity.values()) {
    if (new Set(candidates.map(row => row.accountId)).size < 2) continue;
    for (const side of ["start", "end"] as const) {
      const selected = candidates.filter(row => row[`${side}Value`] != null && row[`${side}Value`] !== 0);
      if (selected.length < 2) continue;
      const latest = selected.map(row => row[`${side}PositionDate`] || "").sort().at(-1);
      for (const row of selected) {
        if (row[`${side}PositionDate`] === latest) continue;
        row[`${side}Value`] = 0;
        row[`${side}ValuationDate`] = latest || null;
      }
      if (selected.filter(row => row[`${side}PositionDate`] === latest).length > 1) {
        for (const row of selected) {
          row[`${side}Value`] = null;
          row.reasons.push("The same security occurs in two DBS sections on one statement date.");
        }
      }
    }
    for (const row of candidates) {
      row.status = row.startValue != null && row.endValue != null && !row.reasons.length
        ? "ok" : "unavailable";
    }
  }
  return { investments, portfolioIds: portfolios.map(portfolio => portfolio.id) };
}
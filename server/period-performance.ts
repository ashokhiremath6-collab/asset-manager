/**
 * Period performance report: money-weighted IRR (XIRR) between two dates.
 *
 * Method, per investment:
 *   outflow of the opening value at the day before the period start,
 *   every recorded cash flow inside the period (buys negative, sells positive),
 *   inflow of the closing value at the period end.
 *
 * Valuation integrity follows the historical gains statement rules: a value is
 * only used when it comes from a dated statement snapshot or a historical
 * price/NAV close to the boundary. Anything else is reported as explicitly
 * unavailable with a reason — never guessed, never silently zeroed.
 */
import {
  addDaysIso,
  parseSnapshotAsOf,
  selectSnapshotOnOrBefore,
} from "./gains-statement";
import {
  historicalHoldingValue,
  type GainsHolding,
  type GainsPortfolio,
  type HistoricalHoldingValue,
} from "./historical-gains-valuation";
import { calculateXIRR, normalizeDateToIso } from "./xirr";
import {
  aggregatePeriodRows,
  type PeriodAggregateRow,
  type PeriodCashFlow,
  type PeriodInvestmentRow,
} from "@shared/period-report";
import { buildCoverageIssues, type CoverageIssue } from "@shared/coverage-issues";
import { effectivePmsCapitalFlows } from "./pms-capital-flows";

export type { PeriodAggregateRow, PeriodCashFlow, PeriodInvestmentRow };

// ─── Inputs ──────────────────────────────────────────────────────────────────

export interface PeriodSnapshot {
  id: string;
  portfolioId?: string | null;
  asOfDate: string; // raw text from DB — ISO or dd-MMM-yyyy
  createdAt: Date | string;
  totalValue?: number | null;
  sourceName?: string | null;
}

export interface PeriodTradeTxn {
  id?: string;
  portfolioId?: string | null;
  entityId?: string | null;
  entityName?: string | null;
  action: string;
  name: string;
  ticker?: string | null;
  isin?: string | null;
  assetType?: string | null;
  quantity?: number | null;
  amount?: number | null;
  charges?: number | null;
  currency?: string | null;
  tradeDate: string;
  switchLinkState?: "NOT_APPLICABLE" | "UNLINKED" | "LINKED" | null;
  /** Non-null on appended undo rows (inverse action, negated amount). */
  reversalOfTransactionId?: string | null;
  needsReview?: boolean | null;
  /** Mutable dashboard snapshots already include this ledger effect. */
  appliedSnapshotId?: string | null;
  appliedHoldingId?: string | null;
  createdAt?: Date | string | null;
}

export interface PeriodPmsCashFlow {
  id?: string;
  portfolioId: string;
  date: string;
  amount: number;
  type: string;
  entryKind?: string | null;
  supersedesId?: string | null;
}

export interface PeriodPerformanceOptions {
  startDate: string; // inclusive ISO
  endDate: string;   // inclusive ISO
  portfolios: GainsPortfolio[];
  snapshots: PeriodSnapshot[];
  getHoldings: (snapshotId: string) => Promise<GainsHolding[]>;
  tradeTransactions: PeriodTradeTxn[];
  pmsCashFlows: PeriodPmsCashFlow[];
  /** Identity-safe entity predicate; rows outside scope are ignored. */
  matchesEntity: (entityId: string | null | undefined, entityName: string | null | undefined) => boolean;
  valueHolding?: (
    portfolio: GainsPortfolio,
    holding: GainsHolding,
    requestedDate: string,
  ) => Promise<HistoricalHoldingValue | null>;
  /** PMS statements are monthly; allow an older boundary statement, disclosed. */
  maxPmsSnapshotAgeDays?: number;
  maxSnapshotAgeDays?: number;
  /** Workspace entities, used to attach display names to per-entity rows. */
  entities?: Array<{ id: string; name: string }>;
  /** A net-worth bridge must not relabel older PMS statement values as exact boundaries. */
  requireExactPmsBoundaries?: boolean;
  /**
   * One-time prospective cutover authorized by the workspace owner. The
   * latest imported positions through `snapshotThroughDate` are deemed to
   * exist at their displayed values on `date`; purchase dates/costs remain
   * untouched. Unchanged positions may carry that value through
   * `carryUnchangedThroughDate` when no exact boundary price is available.
   */
  authorizedOpeningBaseline?: {
    date: string;
    snapshotThroughDate: string;
    carryUnchangedThroughDate: string;
  };
}

// ─── Outputs ─────────────────────────────────────────────────────────────────
// Row and aggregate shapes live in @shared/period-report so the client can
// recompute drill-down aggregates from exactly the filtered rows.

export interface PeriodPerformanceReport {
  startDate: string;
  endDate: string;
  openingDate: string;
  investments: PeriodInvestmentRow[];
  assetClasses: PeriodAggregateRow[];
  totals: PeriodAggregateRow[];
  excludedAssetClasses: Array<{ assetClass: string; reason: string }>;
  warnings: string[];
  issues: CoverageIssue[];
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const SNAPSHOT_CLASSES = ["DIRECT_EQUITY", "MUTUAL_FUND", "FOREIGN_STOCKS"] as const;

const TRADE_ASSET_CLASS: Record<string, string> = {
  equity: "DIRECT_EQUITY",
  mutual_fund: "MUTUAL_FUND",
  foreign_stock: "FOREIGN_STOCKS",
};

function identityOf(row: {
  isin?: string | null;
  ticker?: string | null;
  schemeCode?: string | null;
  name?: string;
  companyName?: string;
}): string {
  const isin = (row.isin || "").trim().toUpperCase();
  if (/^[A-Z]{2}[A-Z0-9]{10}$/.test(isin)) return `isin:${isin}`;
  const schemeCode = (row.schemeCode || "").trim();
  if (/^\d+$/.test(schemeCode)) return `scheme:${schemeCode}`;
  const ticker = (row.ticker || "").trim().toUpperCase();
  if (ticker) return `ticker:${ticker}`;
  const name = ((row as any).companyName || row.name || "").trim().toUpperCase().replace(/\s+/g, " ");
  return `name:${name}`;
}

function exactIdentityOf(row: {
  isin?: string | null;
  ticker?: string | null;
  schemeCode?: string | null;
  rawRowJson?: unknown;
}): string | null {
  const raw = row.rawRowJson && typeof row.rawRowJson === "object"
    ? row.rawRowJson as Record<string, unknown>
    : null;
  const rawIsin = row.isin ?? raw?.isin;
  const isin = (typeof rawIsin === "string" ? rawIsin : "").trim().toUpperCase();
  if (/^[A-Z]{2}[A-Z0-9]{10}$/.test(isin)) return `isin:${isin}`;
  const rawScheme = row.schemeCode ?? raw?.schemeCode ?? raw?.scheme_code;
  const schemeCode = rawScheme == null ? "" : String(rawScheme).trim();
  if (/^\d+$/.test(schemeCode)) return `scheme:${schemeCode}`;
  const ticker = (row.ticker || "").trim().toUpperCase();
  return ticker ? `ticker:${ticker}` : null;
}

export type ReconstructedHolding<T> = {
  holding: T;
  carried: boolean;
  reason?: string;
};

/**
 * Reconstruct statement quantities using only exact ISIN/scheme/ticker
 * identities. Name-only transactions are deliberately not applied. A
 * transaction without an owner is ambiguous when more than one owner has the
 * same instrument in an account; retain that statement value as a carried
 * contribution instead of converting uncertainty into a zero.
 */
export function reconstructSnapshotHoldingsAtAsOf(
  holdings: GainsHolding[],
  portfolio: GainsPortfolio,
  selectedSnapshotId: string,
  asOf: string,
  transactions: PeriodTradeTxn[],
): ReconstructedHolding<GainsHolding>[] {
  const relevant = transactions.filter((txn) => {
    const date = isoTradeDate(txn.tradeDate);
    return txn.portfolioId === portfolio.id
      && txn.appliedSnapshotId === selectedSnapshotId
      && !!date && date > asOf;
  }).sort((a, b) => {
    const date = (isoTradeDate(b.tradeDate) || "").localeCompare(isoTradeDate(a.tradeDate) || "");
    if (date) return date;
    const created = new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    return created || String(b.id || "").localeCompare(String(a.id || ""));
  });
  const result = holdings.map(holding => ({ holding: { ...holding }, carried: false } as ReconstructedHolding<GainsHolding>));
  const findHolding = (txn: PeriodTradeTxn) => {
    if (txn.appliedHoldingId) {
      const byId = result.find(row => (row.holding as any).id === txn.appliedHoldingId);
      if (byId) return byId;
    }
    const identity = exactIdentityOf(txn);
    if (!identity) return null;
    const candidates = result.filter(row => exactIdentityOf(row.holding) === identity
      && (!txn.entityId || (row.holding.entityId ?? portfolio.entityId ?? null) === txn.entityId));
    return candidates.length === 1 ? candidates[0] : null;
  };
  for (const txn of relevant) {
    const action = txn.action.toUpperCase();
    if (action === "DIVIDEND") continue;
    const identity = exactIdentityOf(txn);
    const effectSign = action === "BUY" || action === "SWITCH_IN" ? 1
      : action === "SELL" || action === "SWITCH_OUT" ? -1 : null;
    if (!identity || effectSign == null || txn.quantity == null || !Number.isFinite(txn.quantity) || txn.needsReview) {
      continue;
    }
    let row = findHolding(txn);
    // A future full sale deletes its mutable holding. Recreate only from an
    // exact future outflow; its transaction amount remains a nonzero carry if
    // no historical close can subsequently price it.
    if (!row) {
      const sameIdentityRows = result.filter(candidate => exactIdentityOf(candidate.holding) === identity);
      if (sameIdentityRows.length > 1) {
        for (const candidate of sameIdentityRows) {
          candidate.carried = true;
          candidate.reason = "Future exact-identity activity cannot be allocated across multiple owners; canonical value retained.";
        }
        continue;
      }
    }
    if (!row && effectSign < 0) {
      const quantity = -effectSign * Number(txn.quantity);
      const basis = Math.abs(Number(txn.amount || 0)) || Math.abs(quantity * Number(txn.charges || 0)) || 1;
      row = {
        holding: {
          id: txn.appliedHoldingId || undefined,
          companyName: txn.name,
          ticker: txn.ticker || null,
          isin: txn.isin || null,
          quantity,
          currentValue: basis,
          purchaseValue: basis,
          avgCost: quantity ? basis / quantity : null,
          currency: txn.currency || portfolio.currency || "INR",
          entityId: txn.entityId || portfolio.entityId || null,
          __dashboardRestoredTransactionBasis: basis,
        } as GainsHolding,
        carried: true,
        reason: "Holding was absent after a future full sale; restored from exact transaction basis pending historical price evidence.",
      };
      result.push(row);
      continue;
    }
    if (!row) continue;
    const holdingCurrency = (row.holding.currency || portfolio.currency || "INR").toUpperCase();
    if ((txn.currency || portfolio.currency || "INR").toUpperCase() !== holdingCurrency) {
      row.carried = true;
      row.reason = "Future ledger activity has a currency mismatch; canonical quantity/value retained.";
      continue;
    }
    // The mutable snapshot already contains each applied effect. Walk backwards
    // and undo this row's own signed effect; reversal rows are independent
    // opposite-action effects and therefore naturally net correctly.
    const nextQuantity = row.holding.quantity - effectSign * Number(txn.quantity);
    if (nextQuantity < -1e-9) {
      row.carried = true;
      row.reason = "Undoing future activity would make quantity negative; canonical quantity/value retained.";
      continue;
    }
    row.holding.quantity = Math.abs(nextQuantity) < 1e-9 ? 0 : nextQuantity;
  }
  return result;
}

function normalizedHoldingName(row: { name?: string; companyName?: string }): string {
  return (row.companyName || row.name || "").trim().toUpperCase().replace(/\s+/g, " ");
}

function currencyOf(portfolio: GainsPortfolio, holding?: GainsHolding | null): string {
  return ((holding?.currency || portfolio.currency || "INR") as string).toUpperCase();
}

function isoTradeDate(raw: string): string | null {
  return normalizeDateToIso(raw);
}

function periodIrrPct(
  startValue: number,
  startDate: string,
  flows: PeriodCashFlow[],
  endValue: number,
  endDate: string,
): number | null {
  const cashFlows: { date: Date; amount: number }[] = [];
  if (startValue > 0) cashFlows.push({ date: new Date(`${startDate}T00:00:00Z`), amount: -startValue });
  for (const flow of flows) {
    if (flow.amount !== 0) cashFlows.push({ date: new Date(`${flow.date}T00:00:00Z`), amount: flow.amount });
  }
  if (endValue > 0) cashFlows.push({ date: new Date(`${endDate}T00:00:00Z`), amount: endValue });
  if (cashFlows.length < 2) return null;
  const first = Math.min(...cashFlows.map((f) => f.date.getTime()));
  const last = Math.max(...cashFlows.map((f) => f.date.getTime()));
  if (last - first < 24 * 3600 * 1000) return null; // annualizing < 1 day is meaningless
  const rate = calculateXIRR(cashFlows);
  return rate == null || !isFinite(rate) ? null : rate * 100;
}

interface BoundaryHoldingValue {
  value: number;
  valuationDate: string;
}

type BoundaryResult =
  | {
      status: "ok";
      /**
       * All maps are keyed by entity+identity (see boundaryKeyOf) — never by
       * identity alone. The same ISIN held by two entities in one account is
       * two separate positions; collapsing them would sum both owners' values
       * under whichever entity tag came first.
       */
      values: Map<string, BoundaryHoldingValue>;
      names: Map<string, string>;
      currencies: Map<string, string>;
      /** Entity+identity keys present in the statement that could not be valued. */
      failed: Map<string, string>;
    }
  | { status: "failed"; reason: string };

/** Boundary map key: owning entity (holding tag → portfolio fallback) + identity. */
const boundaryKeyOf = (entityId: string | null, identity: string) =>
  `${entityId ?? ""}\u0000${identity}`;
const parseBoundaryKey = (bkey: string): { entityId: string | null; identity: string } => {
  const sep = bkey.indexOf("\u0000");
  return { entityId: bkey.slice(0, sep) || null, identity: bkey.slice(sep + 1) };
};

// ─── Data coverage windows ───────────────────────────────────────────────────

export interface AssetClassCoverageWindow {
  assetClass: string;
  /** Distinct investments (funds/accounts) in this class. */
  groupCount: number;
  /** Earliest statement date anywhere in the class. */
  firstData: string | null;
  /** Every investment in the class has a statement from this date on; null when some never do. */
  fullFrom: string | null;
  /** Latest statement date in the class. */
  lastData: string | null;
}

/**
 * Compute, per asset class, the date window that statements actually cover.
 * Statement dates only — no holdings loads, no price lookups — so this is
 * safe to serve on page load.
 */
export function computePeriodCoverage(
  portfolios: GainsPortfolio[],
  snapshots: PeriodSnapshot[],
  matchesEntity: (entityId: string | null | undefined, entityName: string | null | undefined) => boolean,
): AssetClassCoverageWindow[] {
  const classes = [...SNAPSHOT_CLASSES, "PMS"] as string[];
  const windows: AssetClassCoverageWindow[] = [];
  for (const assetClass of classes) {
    const ports = portfolios.filter((p) => p.type === assetClass && matchesEntity(p.entityId, null));
    if (ports.length === 0) continue;
    // PMS statement imports can create a new portfolio row per import; a fund
    // is the union of same-name portfolio rows for the same entity.
    const groups = new Map<string, Set<string>>();
    for (const p of ports) {
      const key = assetClass === "PMS"
        ? `${p.name.trim().toUpperCase()}|${p.entityId || ""}`
        : p.id;
      if (!groups.has(key)) groups.set(key, new Set());
      groups.get(key)!.add(p.id);
    }
    let firstData: string | null = null;
    let lastData: string | null = null;
    const groupFirsts: string[] = [];
    let datedGroups = 0;
    for (const ids of Array.from(groups.values())) {
      const dates = snapshots
        .filter((s) => s.portfolioId && ids.has(s.portfolioId))
        .map((s) => parseSnapshotAsOf(s.asOfDate))
        .filter((d): d is string => !!d)
        .sort();
      if (dates.length === 0) continue;
      datedGroups += 1;
      groupFirsts.push(dates[0]);
      if (!firstData || dates[0] < firstData) firstData = dates[0];
      const last = dates[dates.length - 1];
      if (!lastData || last > lastData) lastData = last;
    }
    windows.push({
      assetClass,
      groupCount: groups.size,
      firstData,
      fullFrom: datedGroups === groups.size && groupFirsts.length > 0
        ? groupFirsts.sort()[groupFirsts.length - 1]
        : null,
      lastData,
    });
  }
  return windows;
}

// ─── Report builder ──────────────────────────────────────────────────────────

export async function buildPeriodPerformanceReport(
  options: PeriodPerformanceOptions,
): Promise<PeriodPerformanceReport> {
  const {
    startDate,
    endDate,
    portfolios,
    snapshots,
    getHoldings,
    tradeTransactions,
    pmsCashFlows,
    matchesEntity,
    valueHolding = historicalHoldingValue,
    maxSnapshotAgeDays = 7,
    maxPmsSnapshotAgeDays = 60,
    entities = [],
    requireExactPmsBoundaries = false,
    authorizedOpeningBaseline,
  } = options;
  const openingDate = authorizedOpeningBaseline?.date ?? addDaysIso(startDate, -1);
  const warnings = new Set<string>();
  const investments: PeriodInvestmentRow[] = [];
  const entityNameById = new Map(entities.map((e) => [e.id, e.name]));
  const entityDisplayName = (entityId: string | null | undefined, fallback?: string | null): string | null =>
    (entityId ? entityNameById.get(entityId) ?? null : null) ?? (fallback || null);
  const portfolioNameById = new Map(options.portfolios.map((p) => [p.id, p.name]));
  const holdingsLoads = new Map<string, Promise<GainsHolding[]>>();
  const loadHoldings = (snapshotId: string) => {
    let pending = holdingsLoads.get(snapshotId);
    if (!pending) {
      pending = getHoldings(snapshotId);
      holdingsLoads.set(snapshotId, pending);
    }
    return pending;
  };

  const scopedTxns = tradeTransactions.filter((txn) => matchesEntity(txn.entityId, txn.entityName));

  // ── Snapshot-backed classes: DIRECT_EQUITY / MUTUAL_FUND / FOREIGN_STOCKS ──
  const snapshotPortfolios = portfolios.filter(
    (p) => (SNAPSHOT_CLASSES as readonly string[]).includes(p.type) && matchesEntity(p.entityId, null),
  );

  // Value one portfolio's in-scope holdings at one boundary date.
  const valuePortfolioBoundary = async (
    portfolio: GainsPortfolio,
    boundary: string,
  ): Promise<BoundaryResult> => {
    const portfolioSnaps = snapshots.filter((s) => s.portfolioId === portfolio.id);
    const withinAuthorizedBaselineWindow = !!authorizedOpeningBaseline
      && boundary >= authorizedOpeningBaseline.date
      && boundary <= authorizedOpeningBaseline.carryUnchangedThroughDate;
    const isAuthorizedOpening = withinAuthorizedBaselineWindow
      && boundary === authorizedOpeningBaseline!.date;
    const snapshotBoundary = withinAuthorizedBaselineWindow
      ? authorizedOpeningBaseline!.snapshotThroughDate
      : boundary;
    let snapshot = selectSnapshotOnOrBefore(portfolioSnaps, snapshotBoundary);
    if (!snapshot) {
      return {
        status: "failed",
        reason: `${portfolio.name}: no holdings statement on or before ${boundary}`,
      };
    }
    let holdings: GainsHolding[];
    if (withinAuthorizedBaselineWindow) {
      // Shared registers are often uploaded in parts. Compose the displayed
      // baseline from each owner's newest eligible statement so a newer upload
      // for one owner cannot hide another owner's still-current evidence.
      const eligible = portfolioSnaps
        .filter((candidate) => {
          const date = parseSnapshotAsOf(candidate.asOfDate);
          return !!date && date <= snapshotBoundary;
        })
        .sort((a, b) => {
          const dateOrder = parseSnapshotAsOf(b.asOfDate)!.localeCompare(parseSnapshotAsOf(a.asOfDate)!);
          if (dateOrder !== 0) return dateOrder;
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        });
      const seenOwners = new Set<string>();
      const merged: GainsHolding[] = [];
      let newestContributing: PeriodSnapshot | null = null;
      for (const candidate of eligible) {
        const candidateHoldings = (await loadHoldings(candidate.id)).filter((holding) =>
          matchesEntity(holding.entityId ?? portfolio.entityId, null) && holding.quantity > 0);
        const byOwner = new Map<string, GainsHolding[]>();
        for (const holding of candidateHoldings) {
          const owner = holding.entityId ?? portfolio.entityId ?? "__unassigned__";
          if (!byOwner.has(owner)) byOwner.set(owner, []);
          byOwner.get(owner)!.push(holding);
        }
        let contributed = false;
        for (const [owner, ownerHoldings] of Array.from(byOwner.entries())) {
          if (seenOwners.has(owner)) continue;
          seenOwners.add(owner);
          merged.push(...ownerHoldings);
          contributed = true;
        }
        if (contributed) newestContributing ??= candidate;
      }
      if (newestContributing) snapshot = newestContributing;
      holdings = merged;
    } else {
      holdings = (await loadHoldings(snapshot.id)).filter((holding) =>
        matchesEntity(holding.entityId ?? portfolio.entityId, null) && holding.quantity > 0);
    }
    const snapshotDate = parseSnapshotAsOf(snapshot.asOfDate)!;
    // The one-time prospective bridge declares the displayed positions to be
    // the complete opening state on the authorized baseline date. Ledger rows
    // on or before that cutover are already reflected in those displayed
    // quantities/values and must not be replayed from an older statement date.
    const transactionEvidenceStart = withinAuthorizedBaselineWindow
      ? authorizedOpeningBaseline!.date
      : snapshotDate;
    const snapshotIsRecent = snapshotDate >= addDaysIso(boundary, -maxSnapshotAgeDays);
    // Older statement quantities remain useful when exact identifiers let us
    // apply every intervening ledger quantity deterministically. Name-only,
    // review-required, wrong-currency, or quantity-less activity is not enough
    // evidence and leaves the position explicitly unavailable.
    const tradedAfter = new Map<string, { name: string; entityIds: Set<string | null>; txns: PeriodTradeTxn[] }>();
    const ambiguousTradesByName = new Map<string, PeriodTradeTxn[]>();
    for (const txn of scopedTxns) {
      if (txn.portfolioId !== portfolio.id) continue;
      const iso = isoTradeDate(txn.tradeDate) || "";
      if (iso > transactionEvidenceStart && iso <= boundary) {
        const exactIdentity = exactIdentityOf(txn);
        if (!exactIdentity) {
          const name = normalizedHoldingName(txn);
          if (!ambiguousTradesByName.has(name)) ambiguousTradesByName.set(name, []);
          ambiguousTradesByName.get(name)!.push(txn);
          continue;
        }
        const entry = tradedAfter.get(exactIdentity) ??
          { name: txn.name, entityIds: new Set<string | null>(), txns: [] };
        entry.entityIds.add(txn.entityId ?? null);
        entry.txns.push(txn);
        tradedAfter.set(exactIdentity, entry);
      }
    }
    const values = new Map<string, BoundaryHoldingValue>();
    const names = new Map<string, string>();
    const currencies = new Map<string, string>();
    const failed = new Map<string, string>();
    for (const holding of holdings) {
      const identity = identityOf(holding);
      const exactIdentity = exactIdentityOf(holding);
      const holdingEntityId = holding.entityId ?? portfolio.entityId ?? null;
      const bkey = boundaryKeyOf(holdingEntityId, identity);
      names.set(bkey, holding.companyName);
      currencies.set(bkey, currencyOf(portfolio, holding));
      const traded = exactIdentity ? tradedAfter.get(exactIdentity) : undefined;
      const ambiguousNameTrades = ambiguousTradesByName.get(normalizedHoldingName(holding)) || [];
      if (ambiguousNameTrades.length > 0) {
        failed.set(bkey, `${holding.companyName}: activity after the ${snapshotDate} statement lacks an exact identifier; quantity at ${boundary} cannot be reconciled`);
        continue;
      }
      if (!withinAuthorizedBaselineWindow
        && portfolio.type !== "DIRECT_EQUITY" && !exactIdentity && !snapshotIsRecent) {
        failed.set(bkey, `${holding.companyName}: the ${snapshotDate} statement is older than ${maxSnapshotAgeDays} days and has no exact identifier for repricing`);
        continue;
      }
      let boundaryQuantity = holding.quantity;
      if (traded && (traded.entityIds.has(null) || traded.entityIds.has(holdingEntityId))) {
        const sameIdentityHoldings = holdings.filter((candidate) =>
          exactIdentityOf(candidate) === exactIdentity &&
          (candidate.entityId ?? portfolio.entityId ?? null) === holdingEntityId);
        if (sameIdentityHoldings.length > 1) {
          failed.set(bkey, `${holding.companyName}: multiple statement lots share this identifier; intervening trade quantities cannot be allocated safely`);
          continue;
        }
        if (traded.entityIds.has(null) && holdings.some((candidate) =>
          exactIdentityOf(candidate) === exactIdentity &&
          (candidate.entityId ?? portfolio.entityId ?? null) !== holdingEntityId)) {
          failed.set(bkey, `${holding.companyName}: an intervening trade has no entity attribution while multiple entities hold this identifier`);
          continue;
        }
        let quantityEvidenceComplete = true;
        for (const txn of traded.txns) {
          if (txn.entityId && txn.entityId !== holdingEntityId) continue;
          const txnCurrency = (txn.currency || portfolio.currency || "INR").toUpperCase();
          if (txnCurrency !== currencyOf(portfolio, holding) || txn.needsReview) {
            quantityEvidenceComplete = false;
            break;
          }
          const action = txn.action.toUpperCase();
          if (action === "DIVIDEND") continue;
          if (txn.quantity == null || !Number.isFinite(txn.quantity) ||
            (!txn.reversalOfTransactionId && txn.quantity < 0) ||
            (txn.reversalOfTransactionId && (
              txn.amount == null || !Number.isFinite(txn.amount) || txn.amount >= 0
            ))) {
            quantityEvidenceComplete = false;
            break;
          }
          const quantity = txn.reversalOfTransactionId ? Math.abs(txn.quantity) : txn.quantity;
          if (action === "BUY" || action === "SWITCH_IN") boundaryQuantity += quantity;
          else if (action === "SELL" || action === "SWITCH_OUT") boundaryQuantity -= quantity;
          else {
            quantityEvidenceComplete = false;
            break;
          }
        }
        if (!quantityEvidenceComplete || boundaryQuantity < -1e-9) {
          failed.set(bkey, `${holding.companyName}: intervening trade activity has incomplete or inconsistent quantity evidence`);
          continue;
        }
        if (Math.abs(boundaryQuantity) < 1e-9) boundaryQuantity = 0;
      }
      let value: number | null = null;
      let valuationDate: string | null = null;
      if (boundaryQuantity === 0) {
        value = 0;
        valuationDate = boundary;
      } else if (isAuthorizedOpening
        && boundaryQuantity === holding.quantity
        && holding.currentValue != null && Number.isFinite(holding.currentValue)) {
        // The owner explicitly authorized the displayed imported value as the
        // opening valuation. It is not acquisition cost and does not alter the
        // holding's purchase date.
        value = holding.currentValue;
        valuationDate = boundary;
      } else if (snapshotDate === boundary && holding.currentValue != null && Number.isFinite(holding.currentValue)) {
        value = holding.currentValue;
        valuationDate = snapshotDate;
      } else {
        const historical = await valueHolding(portfolio, { ...holding, quantity: boundaryQuantity }, boundary);
        if (historical) {
          value = historical.marketValue;
          valuationDate = historical.priceDate;
        } else if ((snapshotIsRecent || portfolio.type === "DIRECT_EQUITY" || withinAuthorizedBaselineWindow) &&
          boundaryQuantity === holding.quantity &&
          holding.currentValue != null && Number.isFinite(holding.currentValue)) {
          // Direct Stocks is prospective: an unchanged position carries its
          // last explicit statement value until a contract note changes it or
          // an occasional checkpoint supplies a new value. Repeated statement
          // filing is not required merely because time passed.
          value = holding.currentValue;
          valuationDate = withinAuthorizedBaselineWindow
            ? authorizedOpeningBaseline!.date
            : snapshotDate;
        }
      }
      if (value == null || valuationDate == null) {
        failed.set(bkey, `${holding.companyName}: no price available near ${boundary}`);
        continue;
      }
      if (failed.has(bkey)) continue; // one unpriceable lot poisons the position
      const existing = values.get(bkey);
      values.set(bkey, {
        value: (existing?.value || 0) + value,
        valuationDate: existing && existing.valuationDate < valuationDate ? existing.valuationDate : valuationDate,
      });
    }
    // Positions traded after the statement but absent from it (for example
    // opened between the statement date and the boundary) are also unknown at
    // this boundary — never assumed to be zero. Untagged trades attribute to
    // the portfolio's owner, matching how their flows would attach.
    for (const [identity, txnInfo] of Array.from(tradedAfter.entries())) {
      for (const rawEntityId of Array.from(txnInfo.entityIds)) {
        const bkey = boundaryKeyOf(rawEntityId ?? portfolio.entityId ?? null, identity);
        if (names.has(bkey)) continue; // present in the statement — handled above
        names.set(bkey, txnInfo.name);
        currencies.set(bkey, currencyOf(portfolio));
        failed.set(bkey, `${txnInfo.name}: traded after the ${snapshotDate} statement; value at ${boundary} is unknown`);
      }
    }
    for (const bkey of Array.from(failed.keys())) values.delete(bkey);
    return { status: "ok", values, names, currencies, failed };
  };

  // Collect boundary values per identity per entity per account per asset
  // class — the entity/account split is what makes drill-down filters honest:
  // every row belongs to exactly one entity and one account.
  interface IdentityState {
    name: string;
    assetClass: string;
    currency: string;
    identity: string;
    entityId: string | null;
    entityName: string | null;
    accountId: string | null;
    accountName: string | null;
    start: BoundaryHoldingValue | null;
    end: BoundaryHoldingValue | null;
    startKnown: boolean; // start boundary had a usable statement for its portfolios
    endKnown: boolean;
    reasons: Set<string>;
    /** Set by the entity re-tag guard; forces the row unavailable. */
    forcedUnavailable?: string;
  }
  const identityStates = new Map<string, IdentityState>();
  const stateKeyOf = (assetClass: string, currency: string, entityId: string | null, accountId: string | null, identity: string) =>
    `${assetClass}|${currency}|${entityId || ""}|${accountId || ""}|${identity}`;
  const stateOf = (
    assetClass: string,
    identity: string,
    name: string,
    currency: string,
    entityId: string | null,
    accountId: string | null,
    accountName: string | null,
    entityNameFallback?: string | null,
  ): IdentityState => {
    const key = stateKeyOf(assetClass, currency, entityId, accountId, identity);
    let state = identityStates.get(key);
    if (!state) {
      state = {
        name, assetClass, currency, identity,
        entityId,
        entityName: entityDisplayName(entityId, entityNameFallback),
        accountId,
        accountName,
        start: null, end: null,
        startKnown: true, endKnown: true,
        reasons: new Set(),
      };
      identityStates.set(key, state);
    }
    return state;
  };

  for (const portfolio of snapshotPortfolios) {
    const [startResult, endResult] = [
      await valuePortfolioBoundary(portfolio, openingDate),
      await valuePortfolioBoundary(portfolio, endDate),
    ];

    const applyBoundary = (result: BoundaryResult, which: "start" | "end") => {
      if (result.status === "failed") return;
      // Positions present in the statement but unpriceable are unknown at
      // this boundary — never treated as zero.
      for (const [bkey, reason] of Array.from(result.failed.entries())) {
        const { entityId, identity } = parseBoundaryKey(bkey);
        const state = stateOf(
          portfolio.type,
          identity,
          result.names.get(bkey) || identity,
          result.currencies.get(bkey) || currencyOf(portfolio),
          entityId,
          portfolio.id,
          portfolio.name,
        );
        if (which === "start") state.startKnown = false;
        else state.endKnown = false;
        state.reasons.add(reason);
        warnings.add(`${portfolio.name}: ${reason}`);
      }
      for (const [bkey, boundaryValue] of Array.from(result.values.entries())) {
        const { entityId, identity } = parseBoundaryKey(bkey);
        const state = stateOf(
          portfolio.type,
          identity,
          result.names.get(bkey) || identity,
          result.currencies.get(bkey) || currencyOf(portfolio),
          entityId,
          portfolio.id,
          portfolio.name,
        );
        if (which === "start") {
          state.start = {
            value: (state.start?.value || 0) + boundaryValue.value,
            valuationDate: state.start && state.start.valuationDate < boundaryValue.valuationDate
              ? state.start.valuationDate
              : boundaryValue.valuationDate,
          };
        } else {
          state.end = {
            value: (state.end?.value || 0) + boundaryValue.value,
            valuationDate: state.end && state.end.valuationDate < boundaryValue.valuationDate
              ? state.end.valuationDate
              : boundaryValue.valuationDate,
          };
        }
      }
    };
    applyBoundary(startResult, "start");
    applyBoundary(endResult, "end");

    // A failed boundary makes every identity touching this portfolio unknown
    // at that boundary — including identities only visible at the other one.
    const markUnknown = (result: BoundaryResult, which: "start" | "end") => {
      if (result.status !== "failed") return;
      warnings.add(result.reason);
      const other = which === "start" ? endResult : startResult;
      // The other boundary's statement attribution wins over trade-row tags
      // for the same identity, so both land on the same state instead of a
      // phantom trade-tagged twin. Statement entries are already per-entity.
      const txnAffected = new Map<string, { name: string; currency: string; entityId: string | null; entityName?: string | null }>();
      for (const txn of scopedTxns) {
        if (txn.portfolioId !== portfolio.id) continue;
        txnAffected.set(identityOf(txn), {
          name: txn.name,
          currency: currencyOf(portfolio),
          entityId: txn.entityId ?? portfolio.entityId ?? null,
          entityName: txn.entityName ?? null,
        });
      }
      const affected = new Map<string, { identity: string; name: string; currency: string; entityId: string | null; entityName?: string | null }>();
      if (other.status === "ok") {
        for (const bkey of Array.from(other.values.keys())) {
          const { entityId, identity } = parseBoundaryKey(bkey);
          affected.set(bkey, {
            identity,
            name: other.names.get(bkey) || identity,
            currency: other.currencies.get(bkey) || currencyOf(portfolio),
            entityId,
          });
          txnAffected.delete(identity);
        }
      }
      for (const [identity, info] of Array.from(txnAffected.entries())) {
        affected.set(boundaryKeyOf(info.entityId, identity), { identity, ...info });
      }
      for (const info of Array.from(affected.values())) {
        const state = stateOf(
          portfolio.type, info.identity, info.name, info.currency,
          info.entityId, portfolio.id, portfolio.name, info.entityName,
        );
        if (which === "start") state.startKnown = false;
        else state.endKnown = false;
        state.reasons.add(result.reason);
      }
    };
    markUnknown(startResult, "start");
    markUnknown(endResult, "end");
  }

  // Period trade flows per identity (buys negative, sells positive). Trade
  // rows may lack the entity tag that statement holdings carry, so a flow is
  // attached to an existing state when the identity resolves unambiguously
  // within the trade's account; otherwise it opens its own row.
  const statesByIdentity = new Map<string, IdentityState[]>();
  const indexState = (state: IdentityState) => {
    const indexKey = `${state.assetClass}|${state.currency}|${state.identity}`;
    if (!statesByIdentity.has(indexKey)) statesByIdentity.set(indexKey, []);
    statesByIdentity.get(indexKey)!.push(state);
  };
  for (const state of Array.from(identityStates.values())) indexState(state);

  const flowsByStateKey = new Map<string, PeriodCashFlow[]>();
  for (const txn of scopedTxns) {
    const assetClass = TRADE_ASSET_CLASS[(txn.assetType || "").toLowerCase()] || null;
    if (!assetClass) continue;
    const iso = isoTradeDate(txn.tradeDate);
    if (!iso || iso < startDate || iso > endDate) continue;
    if (txn.amount == null || !Number.isFinite(txn.amount)) continue;
    // Dividend undo keeps the DIVIDEND action on both rows. Exclude both sides
    // of an undone dividend rather than letting equal/opposite same-day flows
    // appear as a spurious contribution and withdrawal in period summaries.
    if (txn.action === "DIVIDEND" && (txn.reversalOfTransactionId ||
      (!!txn.id && scopedTxns.some(candidate => candidate.reversalOfTransactionId === txn.id)))) {
      continue;
    }
    const isSwitch = txn.action === "SWITCH_IN" || txn.action === "SWITCH_OUT";
    // An unlinked switch leg is an internal transfer whose counterpart is not
    // yet known. It must never be mistaken for an external contribution.
    if (isSwitch && txn.switchLinkState !== "LINKED") continue;
    const currency = (txn.currency || "INR").toUpperCase();
    const identity = identityOf(txn);
    const charges = txn.charges != null && Number.isFinite(txn.charges) ? txn.charges : 0;
    // Forward rows: SELL = cash received net of charges, BUY = cash paid with
    // charges. Undo rows carry the inverse action with a negated amount and
    // the original (positive) charges, so their cash flow is the exact
    // negation of the forward formula applied to their own fields.
    const forward = txn.action === "SELL" || txn.action === "SWITCH_OUT" || txn.action === "DIVIDEND"
      ? txn.amount - charges
      : -(txn.amount + charges);
    const amount = txn.reversalOfTransactionId ? -forward : forward;

    const accountId = txn.portfolioId ?? null;
    const txnEntityId = txn.entityId ?? null;
    const candidates = statesByIdentity.get(`${assetClass}|${currency}|${identity}`) || [];
    let state = identityStates.get(stateKeyOf(assetClass, currency, txnEntityId, accountId, identity)) ?? null;
    if (!state && accountId) {
      // Same account, unique entity attribution → the statement's tag wins.
      const sameAccount = candidates.filter((s) => s.accountId === accountId);
      if (sameAccount.length === 1) {
        state = sameAccount[0];
      } else if (sameAccount.length > 1 && !txnEntityId) {
        // Multiple entities hold this identity in the account and the trade
        // carries no entity tag — attributing its cash flow to either owner
        // would be a guess that corrupts both entities' returns. Every
        // variant goes explicitly unavailable instead.
        for (const s of sameAccount) {
          s.forcedUnavailable =
            `${s.name}: a trade in ${s.accountName || "this account"} has no entity attribution while multiple entities hold it; per-entity period return cannot be measured`;
        }
        continue;
      }
    } else if (!state && !accountId && candidates.length === 1) {
      // Legacy trade rows without an account: unambiguous identity only.
      state = candidates[0];
    }
    if (!state) {
      // Trades on identities never seen in snapshots still deserve a row.
      state = stateOf(
        assetClass, identity, txn.name, currency,
        txnEntityId ?? (accountId ? portfolios.find((p) => p.id === accountId)?.entityId ?? null : null),
        accountId,
        accountId ? portfolioNameById.get(accountId) ?? null : null,
        txn.entityName ?? null,
      );
      indexState(state);
    }
    const stateKey = stateKeyOf(state.assetClass, state.currency, state.entityId, state.accountId, state.identity);
    if (!flowsByStateKey.has(stateKey)) flowsByStateKey.set(stateKey, []);
    flowsByStateKey.get(stateKey)!.push({ date: iso, amount });
  }

  // Entity re-tag guard: when the same identity in the same account shows a
  // start value under one entity and an end value under another — with no
  // trades explaining either side — the value moved between entity tags, not
  // between owners. Booking the re-tagged side from zero would fabricate its
  // whole value as gain, so both sides are explicitly unavailable.
  const retagGroups = new Map<string, IdentityState[]>();
  for (const [key, state] of Array.from(identityStates.entries())) {
    const groupKey = `${state.assetClass}|${state.currency}|${state.accountId || ""}|${state.identity}`;
    if (!retagGroups.has(groupKey)) retagGroups.set(groupKey, []);
    retagGroups.get(groupKey)!.push(state);
    void key;
  }
  for (const group of Array.from(retagGroups.values())) {
    if (group.length < 2) continue;
    const flowsOf = (s: IdentityState) =>
      flowsByStateKey.get(stateKeyOf(s.assetClass, s.currency, s.entityId, s.accountId, s.identity)) || [];
    const vanished = group.filter((s) =>
      s.startKnown && s.endKnown && s.start != null && s.end == null &&
      !flowsOf(s).some((f) => f.amount > 0));
    const appeared = group.filter((s) =>
      s.startKnown && s.endKnown && s.start == null && s.end != null &&
      !flowsOf(s).some((f) => f.amount < 0));
    if (vanished.length === 0 || appeared.length === 0) continue;
    for (const state of [...vanished, ...appeared]) {
      state.forcedUnavailable =
        `${state.name}: entity attribution changed between the boundary statements in ${state.accountName || "this account"}; per-entity period return cannot be measured`;
    }
  }

  for (const [key, state] of Array.from(identityStates.entries())) {
    const flows = (flowsByStateKey.get(key) || []).sort((a, b) => a.date.localeCompare(b.date));
    const invested = flows.reduce((sum, f) => sum + (f.amount < 0 ? -f.amount : 0), 0);
    const withdrawn = flows.reduce((sum, f) => sum + (f.amount > 0 ? f.amount : 0), 0);
    const reasons = Array.from(state.reasons);
    let status: "ok" | "unavailable" = "ok";
    let startValue: number | null = null;
    let endValue: number | null = null;

    if (state.forcedUnavailable) {
      status = "unavailable";
      reasons.push(state.forcedUnavailable);
      warnings.add(state.forcedUnavailable);
    } else if (!state.startKnown) {
      status = "unavailable";
    } else {
      // Absent from every valid start statement = position did not exist yet.
      startValue = state.start?.value ?? 0;
    }
    if (status === "ok") {
      if (!state.endKnown) {
        status = "unavailable";
      } else if (state.end) {
        endValue = state.end.value;
      } else if ((startValue || 0) > 0 || invested > 0) {
        // Held during the period but absent from the end statement: only a
        // recorded sale explains that. Otherwise the data is inconsistent.
        if (withdrawn > 0) {
          endValue = 0;
        } else {
          status = "unavailable";
          reasons.push(`${state.name}: no longer in statements at ${endDate} but no recorded sale in the period`);
        }
      } else {
        endValue = 0;
      }
    }
    if (status === "ok" && (startValue || 0) === 0 && (endValue || 0) === 0 && flows.length === 0) {
      continue; // nothing happened in this period
    }

    const gain = status === "ok"
      ? (endValue || 0) - (startValue || 0) + flows.reduce((sum, f) => sum + f.amount, 0)
      : null;
    // Snapshot-class boundary values are priced within the staleness window
    // (last trading day on or before the boundary), so the value *is* the
    // boundary value — anchor the XIRR at the requested period boundaries.
    const irrPct = status === "ok"
      ? periodIrrPct(startValue || 0, openingDate, flows, endValue || 0, endDate)
      : null;

    investments.push({
      key,
      name: state.name,
      assetClass: state.assetClass,
      currency: state.currency,
      entityId: state.entityId,
      entityName: state.entityName,
      accountId: state.accountId,
      accountName: state.accountName,
      status,
      reasons,
      startValue: status === "ok" ? startValue : null,
      endValue: status === "ok" ? endValue : null,
      startValuationDate: status === "ok" && state.startKnown ? openingDate : null,
      endValuationDate: status === "ok" && state.endKnown ? endDate : null,
      invested,
      withdrawn,
      gain,
      irrPct,
      flows,
    });
  }

  // ── PMS: each FUND is one investment, valued from statement totals.
  // Re-imports create a new portfolio row per statement upload, so a fund is
  // the union of same-name rows for the same entity — statements and cash
  // flows split across those rows must be combined before valuation. ──
  const pmsPortfolios = portfolios.filter((p) => p.type === "PMS" && matchesEntity(p.entityId, null));
  const pmsGroups = new Map<string, GainsPortfolio[]>();
  for (const p of pmsPortfolios) {
    const groupKey = `${p.name.trim().toUpperCase()}|${p.entityId || ""}`;
    if (!pmsGroups.has(groupKey)) pmsGroups.set(groupKey, []);
    pmsGroups.get(groupKey)!.push(p);
  }
  for (const [groupKey, groupRows] of Array.from(pmsGroups.entries())) {
    const portfolio = groupRows[0]; // representative row for name/currency
    const groupIds = new Set(groupRows.map((r) => r.id));
    const currency = currencyOf(portfolio);
    // Union statements across re-import rows; when the same statement date
    // was imported more than once, keep the most recent import.
    const snapByDate = new Map<string, PeriodSnapshot>();
    for (const s of snapshots) {
      if (!s.portfolioId || !groupIds.has(s.portfolioId)) continue;
      if (s.sourceName === "Manual PMS corpus") continue;
      const date = parseSnapshotAsOf(s.asOfDate);
      if (!date) continue;
      const prev = snapByDate.get(date);
      const createdMs = (snap: PeriodSnapshot) =>
        snap.createdAt ? new Date(snap.createdAt).getTime() : 0;
      if (!prev || createdMs(s) > createdMs(prev)) {
        snapByDate.set(date, s);
      }
    }
    const portfolioSnaps = Array.from(snapByDate.values());
    if (authorizedOpeningBaseline) {
      const shown = selectSnapshotOnOrBefore(
        portfolioSnaps,
        authorizedOpeningBaseline.snapshotThroughDate,
      );
      if (shown?.totalValue != null && Number.isFinite(shown.totalValue)) {
        investments.push({
          key: `PMS|${currency}|fund:${groupKey}`,
          name: portfolio.name,
          assetClass: "PMS",
          currency,
          entityId: portfolio.entityId ?? null,
          entityName: entityDisplayName(portfolio.entityId),
          accountId: portfolio.id,
          accountName: portfolio.name,
          status: "ok",
          reasons: [],
          startValue: shown.totalValue,
          endValue: shown.totalValue,
          startValuationDate: authorizedOpeningBaseline.date,
          endValuationDate: authorizedOpeningBaseline.date,
          invested: 0,
          withdrawn: 0,
          gain: 0,
          irrPct: 0,
          flows: [],
        });
        continue;
      }
    }
    const flowsAll = effectivePmsCapitalFlows(pmsCashFlows.map((flow, index) => ({
      ...flow,
      id: flow.id || `legacy:${index}`,
    })))
      .filter((f) => groupIds.has(f.portfolioId))
      .map((f) => ({ ...f, iso: isoTradeDate(f.date) }))
      .filter((f): f is typeof f & { iso: string } => !!f.iso);

    const boundarySnap = (boundary: string) => {
      const snap = selectSnapshotOnOrBefore(portfolioSnaps, boundary);
      if (!snap) return null;
      const date = parseSnapshotAsOf(snap.asOfDate)!;
      if (date < addDaysIso(boundary, -maxPmsSnapshotAgeDays)) return null;
      if (snap.totalValue == null || !Number.isFinite(snap.totalValue)) return null;
      return { date, value: snap.totalValue };
    };

    const startSnap = boundarySnap(openingDate);
    const endSnap = boundarySnap(endDate);
    const reasons: string[] = [];
    let status: "ok" | "unavailable" = "ok";
    let startValue = 0;
    let startAnchor = openingDate;
    if (startSnap) {
      startValue = startSnap.value;
      startAnchor = startSnap.date;
    } else {
      // Only a recorded contribution proves the fund began inside the period.
      // Statement dates are data-coverage evidence, not inception evidence —
      // the first statement merely marks when imports began, and treating it
      // as inception books the fund's entire value as fabricated "gain".
      const earliestFlow = flowsAll
        .slice()
        .sort((a, b) => a.iso.localeCompare(b.iso))[0];
      if (earliestFlow && earliestFlow.iso > openingDate &&
        (earliestFlow.type === "CONTRIBUTION" || earliestFlow.type === "INVESTMENT")) {
        startValue = 0; // fund verifiably began inside the period
      } else if (!earliestFlow) {
        status = "unavailable";
        reasons.push(`${portfolio.name}: no statement near ${startDate} and no recorded contributions — cannot tell when this fund began`);
      } else if (earliestFlow.iso > openingDate) {
        status = "unavailable";
        reasons.push(`${portfolio.name}: earliest recorded cash flow after ${startDate} is a ${earliestFlow.type.toLowerCase()}, not a contribution — inception cannot be verified`);
      } else {
        status = "unavailable";
        reasons.push(`${portfolio.name}: no PMS statement within ${maxPmsSnapshotAgeDays} days before ${startDate}`);
      }
    }
    if (!endSnap && status === "ok") {
      status = "unavailable";
      reasons.push(`${portfolio.name}: no PMS statement within ${maxPmsSnapshotAgeDays} days before ${endDate}`);
    }
    if (requireExactPmsBoundaries && startSnap && startSnap.date !== openingDate) {
      status = "unavailable";
      reasons.push(`${portfolio.name}: opening value is only available as of ${startSnap.date}, not ${openingDate}`);
    }
    if (requireExactPmsBoundaries && endSnap && endSnap.date !== endDate) {
      status = "unavailable";
      reasons.push(`${portfolio.name}: closing value is only available as of ${endSnap.date}, not ${endDate}`);
    }
    const endValue = endSnap?.value ?? 0;
    const endAnchor = endSnap?.date ?? endDate;

    // Cash flows recorded inside the requested period but after the end
    // statement fall outside the measurable window — the IRR would silently
    // ignore real money movements, so the row is explicitly unavailable.
    if (status === "ok" && endAnchor < endDate) {
      const gapFlowCount = flowsAll.filter((f) =>
        f.iso > endAnchor && f.iso <= endDate &&
        (f.type === "CONTRIBUTION" || f.type === "INVESTMENT" || f.type === "WITHDRAWAL" ||
          f.type === "CAPITAL_DISTRIBUTION" || f.type === "DISTRIBUTION")).length;
      if (gapFlowCount > 0) {
        status = "unavailable";
        reasons.push(`${portfolio.name}: ${gapFlowCount} cash flow(s) recorded after its ${endAnchor} statement; the period up to ${endDate} cannot be measured`);
      }
    }

    const flows: PeriodCashFlow[] = flowsAll
      .filter((f) => f.iso > (requireExactPmsBoundaries ? openingDate : startAnchor) && f.iso <= endAnchor)
      .map((f) => {
        if (f.type === "CONTRIBUTION" || f.type === "INVESTMENT") return { date: f.iso, amount: -f.amount };
        if (f.type === "WITHDRAWAL" || f.type === "CAPITAL_DISTRIBUTION" || f.type === "DISTRIBUTION") {
          return { date: f.iso, amount: f.amount };
        }
        return null;
      })
      .filter((f): f is PeriodCashFlow => f !== null)
      .sort((a, b) => a.date.localeCompare(b.date));
    const invested = flows.reduce((sum, f) => sum + (f.amount < 0 ? -f.amount : 0), 0);
    const withdrawn = flows.reduce((sum, f) => sum + (f.amount > 0 ? f.amount : 0), 0);
    if (status === "ok" && startValue === 0 && endValue === 0 && flows.length === 0) continue;

    if (status === "ok" && startSnap && startSnap.date !== openingDate) {
      warnings.add(`${portfolio.name}: period start valued from its ${startSnap.date} statement.`);
    }
    if (status === "ok" && endSnap && endSnap.date !== endDate) {
      warnings.add(`${portfolio.name}: period end valued from its ${endSnap.date} statement.`);
    }

    investments.push({
      key: `PMS|${currency}|fund:${groupKey}`,
      name: portfolio.name,
      assetClass: "PMS",
      currency,
      entityId: portfolio.entityId ?? null,
      entityName: entityDisplayName(portfolio.entityId),
      accountId: portfolio.id,
      accountName: portfolio.name,
      status,
      reasons,
      startValue: status === "ok" ? startValue : null,
      endValue: status === "ok" ? endValue : null,
      startValuationDate: status === "ok" ? startAnchor : null,
      endValuationDate: status === "ok" ? endAnchor : null,
      invested,
      withdrawn,
      gain: status === "ok" ? endValue - startValue + flows.reduce((sum, f) => sum + f.amount, 0) : null,
      irrPct: status === "ok"
        ? periodIrrPct(startValue, startAnchor, flows, endValue, endAnchor)
        : null,
      flows,
    });
  }

  // ── Aggregates (shared with the client's drill-down recomputation) ──
  const classKeys = Array.from(new Set(investments.map((r) => `${r.assetClass}|${r.currency}`)));
  const assetClasses = classKeys
    .map((key) => {
      const [assetClass, currency] = key.split("|");
      return aggregatePeriodRows(
        investments.filter((r) => r.assetClass === assetClass && r.currency === currency),
        assetClass,
        currency,
        openingDate,
        endDate,
      );
    })
    .sort((a, b) => a.assetClass.localeCompare(b.assetClass) || a.currency.localeCompare(b.currency));

  const currencyKeys = Array.from(new Set(investments.map((r) => r.currency)));
  const totals = currencyKeys
    .map((currency) => aggregatePeriodRows(investments.filter((r) => r.currency === currency), "ALL", currency, openingDate, endDate))
    .sort((a, b) => a.currency.localeCompare(b.currency));

  // Asset classes present in the workspace that this report cannot cover.
  const coveredTypes = new Set([...SNAPSHOT_CLASSES, "PMS"]);
  const excludedAssetClasses = Array.from(new Set(
    portfolios
      .filter((p) => !coveredTypes.has(p.type) && matchesEntity(p.entityId, null))
      .map((p) => p.type),
  )).map((assetClass) => ({
    assetClass,
    reason: "No dated valuation history — period IRR would require guessed values.",
  }));

  investments.sort((a, b) =>
    a.assetClass.localeCompare(b.assetClass) ||
    ((b.endValue ?? 0) - (a.endValue ?? 0)) ||
    a.name.localeCompare(b.name));

  return {
    startDate,
    endDate,
    openingDate,
    investments,
    assetClasses,
    totals,
    excludedAssetClasses,
    warnings: Array.from(warnings),
    issues: buildCoverageIssues(investments, excludedAssetClasses),
  };
}

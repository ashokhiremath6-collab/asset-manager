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
import { nearestStatementDate } from "@shared/statement-date";
import {
  aggregatePeriodRows,
  aggregateStatementPeriodRows,
  type PeriodAggregateRow,
  type PeriodCashFlow,
  type PeriodInvestmentRow,
} from "@shared/period-report";

export type { PeriodAggregateRow, PeriodCashFlow, PeriodInvestmentRow };

// ─── Inputs ──────────────────────────────────────────────────────────────────

export interface PeriodSnapshot {
  id: string;
  portfolioId?: string | null;
  asOfDate: string; // raw text from DB — ISO or dd-MMM-yyyy
  createdAt: Date | string;
  totalValue?: number | null;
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
  amount?: number | null;
  charges?: number | null;
  currency?: string | null;
  tradeDate: string;
  switchLinkState?: "NOT_APPLICABLE" | "UNLINKED" | "LINKED" | null;
  entryMode?: "APPLIED" | "HISTORY_ONLY" | null;
  /** Exact holding lineage, when the ledger row was linked to a position. */
  appliedHoldingId?: string | null;
  /** Non-null on appended undo rows (inverse action, negated amount). */
  reversalOfTransactionId?: string | null;
}

export interface PeriodPmsCashFlow {
  portfolioId: string;
  date: string;
  amount: number;
  type: string;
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
  /**
   * Historical PMS reports use the latest statement on or before each requested
   * boundary and disclose its actual date. The default covers quarterly uploads.
   */
  maxPmsSnapshotAgeDays?: number;
  /** Explicit statement-window UI only; generic reports keep their existing policy. */
  nearestPmsStatements?: boolean;
  pmsStatementThroughDate?: string;
  maxSnapshotAgeDays?: number;
  /** Per-class checkpoint age limits; LRS supports quarterly position statements. */
  maxSnapshotAgeDaysByClass?: Partial<Record<(typeof SNAPSHOT_CLASSES)[number], number>>;
  /** Workspace entities, used to attach display names to per-entity rows. */
  entities?: Array<{ id: string; name: string }>;
  /** A net-worth bridge must not relabel older PMS statement values as exact boundaries. */
  requireExactPmsBoundaries?: boolean;
  /** Allow the dashboard bridge only to carry prior PMS statement marks. */
  allowEstimatedPmsBoundaries?: boolean;
  /** Dashboard balance sheet: carry the last imported LRS positions until
   * the next statement, regardless of separate period-return cash flows. */
  carryForeignSnapshotPositions?: boolean;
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
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const SNAPSHOT_CLASSES = ["DIRECT_EQUITY", "MUTUAL_FUND", "FOREIGN_STOCKS"] as const;

const TRADE_ASSET_CLASS: Record<string, string> = {
  equity: "DIRECT_EQUITY",
  mutual_fund: "MUTUAL_FUND",
  foreign_stock: "FOREIGN_STOCKS",
};

function identityOf(row: { isin?: string | null; ticker?: string | null; name?: string; companyName?: string }): string {
  const isin = (row.isin || "").trim().toUpperCase();
  if (/^[A-Z]{2}[A-Z0-9]{10}$/.test(isin)) return `isin:${isin}`;
  const ticker = (row.ticker || "").trim().toUpperCase();
  if (ticker) return `ticker:${ticker}`;
  const name = ((row as any).companyName || row.name || "").trim().toUpperCase().replace(/\s+/g, " ");
  return `name:${name}`;
}

function currencyOf(portfolio: GainsPortfolio, holding?: GainsHolding | null): string {
  return ((holding?.currency || portfolio.currency || "INR") as string).toUpperCase();
}

function isoTradeDate(raw: string): string | null {
  return normalizeDateToIso(raw);
}

export function periodIrrPct(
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
  statementDate: string;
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
      holdingIds: Map<string, Set<string>>;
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
    maxSnapshotAgeDaysByClass = { FOREIGN_STOCKS: 100 },
    maxPmsSnapshotAgeDays = 100,
    nearestPmsStatements = false,
    pmsStatementThroughDate = endDate,
    entities = [],
    requireExactPmsBoundaries = false,
    allowEstimatedPmsBoundaries = false,
    carryForeignSnapshotPositions = false,
  } = options;
  const openingDate = addDaysIso(startDate, -1);
  const warnings = new Set<string>();
  const investments: PeriodInvestmentRow[] = [];
  const entityNameById = new Map(entities.map((e) => [e.id, e.name]));
  const entityDisplayName = (entityId: string | null | undefined, fallback?: string | null): string | null =>
    (entityId ? entityNameById.get(entityId) ?? null : null) ?? (fallback || null);
  const portfolioNameById = new Map(options.portfolios.map((p) => [p.id, p.name]));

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
    const snapshot = selectSnapshotOnOrBefore(portfolioSnaps, boundary);
    if (!snapshot) {
      return {
        status: "failed",
        reason: `${portfolio.name}: no holdings statement on or before ${boundary}`,
      };
    }
    const snapshotDate = parseSnapshotAsOf(snapshot.asOfDate)!;
    const allowedSnapshotAgeDays = maxSnapshotAgeDaysByClass[portfolio.type as (typeof SNAPSHOT_CLASSES)[number]]
      ?? maxSnapshotAgeDays;
    if (snapshotDate < addDaysIso(boundary, -allowedSnapshotAgeDays) &&
        !(carryForeignSnapshotPositions && portfolio.type === "FOREIGN_STOCKS")) {
      return {
        status: "failed",
        reason: `${portfolio.name}: latest statement (${snapshotDate}) is more than ${allowedSnapshotAgeDays} days before ${boundary}`,
      };
    }
    if (portfolio.type === "FOREIGN_STOCKS" && snapshotDate < boundary) {
      warnings.add(`${portfolio.name}: ${boundary} positions use the latest LRS statement on or before that date (${snapshotDate}).`);
    }
    const holdings = (await getHoldings(snapshot.id)).filter((h) =>
      matchesEntity(h.entityId ?? portfolio.entityId, null) && h.quantity > 0);
    // A recorded trade between the statement date and the boundary means the
    // statement quantity is stale for that identity. An entity-tagged trade
    // only stales that entity's position; an untagged trade could belong to
    // any owner of the identity, so it stales every variant (null = wildcard).
    const tradedAfter = new Map<string, { name: string; entityIds: Set<string | null> }>();
    for (const txn of scopedTxns) {
      if (txn.portfolioId !== portfolio.id) continue;
      if (carryForeignSnapshotPositions && portfolio.type === "FOREIGN_STOCKS") continue;
      const iso = isoTradeDate(txn.tradeDate) || "";
      if (iso > snapshotDate && iso <= boundary) {
        const identity = identityOf(txn);
        const entry = tradedAfter.get(identity) ?? { name: txn.name, entityIds: new Set<string | null>() };
        entry.entityIds.add(txn.entityId ?? null);
        tradedAfter.set(identity, entry);
      }
    }
    const values = new Map<string, BoundaryHoldingValue>();
    const names = new Map<string, string>();
    const currencies = new Map<string, string>();
    const holdingIds = new Map<string, Set<string>>();
    const failed = new Map<string, string>();
    for (const holding of holdings) {
      const identity = identityOf(holding);
      const holdingEntityId = holding.entityId ?? portfolio.entityId ?? null;
      const bkey = boundaryKeyOf(holdingEntityId, identity);
      names.set(bkey, holding.companyName);
      currencies.set(bkey, currencyOf(portfolio, holding));
      const holdingId = (holding as GainsHolding & { id?: string | null }).id;
      if (holdingId) {
        const ids = holdingIds.get(bkey) ?? new Set<string>();
        ids.add(holdingId);
        holdingIds.set(bkey, ids);
      }
      const traded = tradedAfter.get(identity);
      if (traded && (traded.entityIds.has(null) || traded.entityIds.has(holdingEntityId))) {
        failed.set(bkey, `${holding.companyName}: traded after the ${snapshotDate} statement; value at ${boundary} is unknown`);
        continue;
      }
      let value: number | null = null;
      let valuationDate: string | null = null;
      if (snapshotDate === boundary && holding.currentValue != null && Number.isFinite(holding.currentValue)) {
        value = holding.currentValue;
        valuationDate = snapshotDate;
      } else {
        const historical = await valueHolding(portfolio, holding, boundary);
        if (historical) {
          value = historical.marketValue;
          valuationDate = historical.priceDate;
        } else if (holding.currentValue != null && Number.isFinite(holding.currentValue)) {
          // No market price resolved (for example a name-only statement row),
          // but the statement itself is inside the staleness window — its
          // stated value is exactly as fresh as a price on the same date.
          // (The snapshot-age check above guarantees the window; identities
          // traded after the statement were already excluded.)
          value = holding.currentValue;
          valuationDate = snapshotDate;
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
        statementDate: existing && existing.statementDate < snapshotDate ? existing.statementDate : snapshotDate,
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
    return { status: "ok", values, names, currencies, holdingIds, failed };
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
    holdingIds: Set<string>;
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
        holdingIds: new Set(),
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
        for (const holdingId of Array.from(result.holdingIds.get(bkey) || [])) state.holdingIds.add(holdingId);
        if (which === "start") {
          state.start = {
            value: (state.start?.value || 0) + boundaryValue.value,
            valuationDate: state.start && state.start.valuationDate < boundaryValue.valuationDate
              ? state.start.valuationDate
              : boundaryValue.valuationDate,
            statementDate: state.start && state.start.statementDate < boundaryValue.statementDate
              ? state.start.statementDate
              : boundaryValue.statementDate,
          };
        } else {
          state.end = {
            value: (state.end?.value || 0) + boundaryValue.value,
            valuationDate: state.end && state.end.valuationDate < boundaryValue.valuationDate
              ? state.end.valuationDate
              : boundaryValue.valuationDate,
            statementDate: state.end && state.end.statementDate < boundaryValue.statementDate
              ? state.end.statementDate
              : boundaryValue.statementDate,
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
  const flowStateByTxn = new Map<PeriodTradeTxn, IdentityState>();
  for (const txn of scopedTxns) {
    if (txn.action === "MERGER_IN" || txn.action === "MERGER_OUT") continue;
    const assetClass = TRADE_ASSET_CLASS[(txn.assetType || "").toLowerCase()] || null;
    if (!assetClass) continue;
    const iso = isoTradeDate(txn.tradeDate);
    if (!iso || iso < startDate || iso > endDate) continue;
    if (txn.amount == null || !Number.isFinite(txn.amount)) continue;
    // Dividend undo keeps the DIVIDEND action on both rows. Exclude both sides
    // of an undone dividend rather than letting equal/opposite same-day flows
    // appear as a spurious contribution and withdrawal in period summaries.
    if (["DIVIDEND", "MERGER_CASH"].includes(txn.action) && (txn.reversalOfTransactionId ||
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
    const forward = txn.action === "SELL" || txn.action === "SWITCH_OUT" || txn.action === "DIVIDEND" || txn.action === "MERGER_CASH"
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
    flowStateByTxn.set(txn, state);
  }

  // Currency-integrity guard. A dated ledger flow cannot be combined directly
  // with boundary values in another currency. Only exact, account-and-owner
  // scoped security identity is considered here; name-only rows are
  // deliberately excluded so two legitimate positions sharing a display name
  // are not conflated. Reversed ledger pairs remain neutral under the existing
  // flow semantics and therefore do not trigger this guard.
  const reversedTxnIds = new Set(scopedTxns
    .map((txn) => txn.reversalOfTransactionId)
    .filter((id): id is string => !!id));
  for (const txn of scopedTxns) {
    const assetClass = TRADE_ASSET_CLASS[(txn.assetType || "").toLowerCase()] || null;
    const iso = isoTradeDate(txn.tradeDate);
    if (!assetClass || !iso || iso < startDate || iso > endDate) continue;
    if (txn.amount == null || !Number.isFinite(txn.amount)) continue;
    if (txn.reversalOfTransactionId || (!!txn.id && reversedTxnIds.has(txn.id))) continue;
    const isSwitch = txn.action === "SWITCH_IN" || txn.action === "SWITCH_OUT";
    if (isSwitch && txn.switchLinkState !== "LINKED") continue;
    // The flow engine consumes every finite, non-zero monetary ledger row,
    // including fund-style SUBSCRIPTION/REDEMPTION and income/fee labels.
    // SPLIT is a quantity-only event and must not create a currency conflict.
    if (txn.action === "SPLIT" || txn.amount === 0) continue;
    const accountId = txn.portfolioId ?? null;
    if (!accountId) continue;
    const portfolioEntityId = portfolios.find((portfolio) => portfolio.id === accountId)?.entityId ?? null;
    const txnEntityId = txn.entityId ?? portfolioEntityId;
    const txnCurrency = (txn.currency || "INR").toUpperCase();
    const txnIdentity = identityOf(txn);
    const hasSecurityIdentity = txnIdentity.startsWith("isin:") || txnIdentity.startsWith("ticker:");
    const matched = Array.from(identityStates.values()).filter((state) => {
      if (state.assetClass !== assetClass || state.accountId !== accountId || state.entityId !== txnEntityId) return false;
      if (txn.appliedHoldingId && state.holdingIds.has(txn.appliedHoldingId)) return true;
      return hasSecurityIdentity && state.identity === txnIdentity;
    });
    const boundaryStates = matched.filter((state) =>
      state.currency !== txnCurrency && (state.start != null || state.end != null));
    if (boundaryStates.length === 0) continue;
    const affected = new Set<IdentityState>(boundaryStates);
    const flowState = flowStateByTxn.get(txn);
    if (flowState) affected.add(flowState);
    for (const state of affected) {
      state.forcedUnavailable =
        `${state.name}: ${txnCurrency} ledger cash flow does not match ${boundaryStates[0].currency} boundary valuation currency; no dated FX normalization is available`;
    }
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
        if (withdrawn > 0 || (carryForeignSnapshotPositions && state.assetClass === "FOREIGN_STOCKS")) {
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

    const valuationEstimated = carryForeignSnapshotPositions && state.assetClass === "FOREIGN_STOCKS" &&
      ((state.start?.statementDate != null && state.start.statementDate < openingDate) ||
       (state.end?.statementDate != null && state.end.statementDate < endDate));
    const gain = status === "ok" && !valuationEstimated
      ? (endValue || 0) - (startValue || 0) + flows.reduce((sum, f) => sum + f.amount, 0)
      : null;
    // Snapshot-class boundary values are priced within the staleness window
    // (last trading day on or before the boundary), so the value *is* the
    // boundary value — anchor the XIRR at the requested period boundaries.
    const irrPct = status === "ok" && !valuationEstimated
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
      startValuationDate: status === "ok" && state.startKnown
        ? (carryForeignSnapshotPositions && state.assetClass === "FOREIGN_STOCKS"
          ? state.start?.valuationDate ?? openingDate : openingDate) : null,
      endValuationDate: status === "ok" && state.endKnown
        ? (carryForeignSnapshotPositions && state.assetClass === "FOREIGN_STOCKS"
          ? state.end?.valuationDate ?? endDate : endDate) : null,
      startPositionDate: status === "ok" && state.startKnown ? state.start?.statementDate ?? null : null,
      endPositionDate: status === "ok" && state.endKnown ? state.end?.statementDate ?? null : null,
      valuationEstimated,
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
    const flowsAll = pmsCashFlows
      .filter((f) => groupIds.has(f.portfolioId))
      .map((f) => ({ ...f, iso: isoTradeDate(f.date) }))
      .filter((f): f is typeof f & { iso: string } => !!f.iso);
    const boundarySnap = (boundary: string) => {
      const nearestDate = nearestPmsStatements ? nearestStatementDate(
        [...snapByDate.keys()].filter(date => date <= pmsStatementThroughDate), boundary) : null;
      const snap = nearestPmsStatements
        ? (nearestDate ? snapByDate.get(nearestDate) : null)
        : selectSnapshotOnOrBefore(portfolioSnaps, boundary);
      if (!snap) return null;
      const date = parseSnapshotAsOf(snap.asOfDate)!;
      if (!nearestPmsStatements && date < addDaysIso(boundary, -maxPmsSnapshotAgeDays) &&
          !(requireExactPmsBoundaries && allowEstimatedPmsBoundaries)) return null;
      if (snap.totalValue == null || !Number.isFinite(snap.totalValue)) return null;
      return { date, value: snap.totalValue };
    };

    const startSnap = boundarySnap(nearestPmsStatements ? startDate : openingDate);
    const endSnap = boundarySnap(endDate);
    const reasons: string[] = [];
    let status: "ok" | "unavailable" = "ok";
    let startValue = 0;
    let startAnchor = openingDate;
    // Re-import rows are unioned by fund name and owner. In bridge mode, do not
    // combine statement marks and cash movements if those rows disagree on
    // currency: their identity cannot be safely established from this input.
    if ((requireExactPmsBoundaries || nearestPmsStatements) &&
        new Set(groupRows.map((row) => currencyOf(row))).size > 1) {
      status = "unavailable";
      reasons.push(`${portfolio.name}: PMS re-import rows have conflicting currencies; the fund identity cannot be reconciled`);
    }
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
      if (!nearestPmsStatements && earliestFlow && earliestFlow.iso > openingDate && earliestFlow.type === "INVESTMENT") {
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
    const mayEstimatePmsBoundaries = requireExactPmsBoundaries && allowEstimatedPmsBoundaries;
    if (requireExactPmsBoundaries && !allowEstimatedPmsBoundaries && startSnap && startSnap.date !== openingDate) {
      status = "unavailable";
      reasons.push(`${portfolio.name}: opening value is only available as of ${startSnap.date}, not ${openingDate}`);
    }
    if (requireExactPmsBoundaries && !allowEstimatedPmsBoundaries && endSnap && endSnap.date !== endDate) {
      status = "unavailable";
      reasons.push(`${portfolio.name}: closing value is only available as of ${endSnap.date}, not ${endDate}`);
    }
    const endValue = endSnap?.value ?? 0;
    const endAnchor = endSnap?.date ?? endDate;
    // A shared monthly mark is valid for the explicitly estimated balance-sheet
    // bridge, but cannot establish an elapsed statement window for period XIRR.
    if (nearestPmsStatements && startSnap && endSnap &&
        (startAnchor > endAnchor || (startAnchor === endAnchor && !mayEstimatePmsBoundaries))) {
      status = "unavailable";
      reasons.push(`${portfolio.name}: both dates resolve to ${startAnchor}; choose a wider interval or upload another statement.`);
    }

    // Cash flows recorded inside the requested period but after the end
    // statement fall outside the measurable window — the IRR would silently
    // ignore real money movements, so the row is explicitly unavailable.
    if (status === "ok" && endAnchor < endDate && !mayEstimatePmsBoundaries && !nearestPmsStatements) {
      const gapFlowCount = flowsAll.filter((f) =>
        f.iso > endAnchor && f.iso <= endDate &&
        (f.type === "INVESTMENT" || f.type === "WITHDRAWAL" || f.type === "DISTRIBUTION")).length;
      if (gapFlowCount > 0) {
        status = "unavailable";
        reasons.push(`${portfolio.name}: ${gapFlowCount} cash flow(s) recorded after its ${endAnchor} statement; the period up to ${endDate} cannot be measured`);
      }
    }

    const flows: PeriodCashFlow[] = flowsAll
      .filter((f) => f.iso > (requireExactPmsBoundaries ? openingDate : startAnchor) && f.iso <= endAnchor)
      .map((f) => {
        if (f.type === "INVESTMENT") return { date: f.iso, amount: -f.amount };
        if (f.type === "WITHDRAWAL" || f.type === "DISTRIBUTION") return { date: f.iso, amount: f.amount };
        return null;
      })
      .filter((f): f is PeriodCashFlow => f !== null)
      .sort((a, b) => a.date.localeCompare(b.date));
    const invested = flows.reduce((sum, f) => sum + (f.amount < 0 ? -f.amount : 0), 0);
    const withdrawn = flows.reduce((sum, f) => sum + (f.amount > 0 ? f.amount : 0), 0);
    if (status === "ok" && startValue === 0 && endValue === 0 && flows.length === 0) continue;

    const valuationEstimated = status === "ok" && mayEstimatePmsBoundaries && (
      (startSnap != null && startSnap.date !== openingDate) ||
      (endSnap != null && endSnap.date !== endDate)
    );
    if (status === "ok" && startSnap && startSnap.date !== openingDate) {
      warnings.add(mayEstimatePmsBoundaries
        ? `${portfolio.name}: bridge opening carries its latest ${startSnap.date} statement position.`
        : `${portfolio.name}: period start valued from its ${startSnap.date} statement.`);
    }
    if (status === "ok" && endSnap && endSnap.date !== endDate) {
      warnings.add(mayEstimatePmsBoundaries
        ? `${portfolio.name}: bridge closing carries its latest ${endSnap.date} statement position.`
        : `${portfolio.name}: period end valued from its ${endSnap.date} statement.`);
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
      valuationEstimated,
      invested,
      withdrawn,
      gain: status === "ok" && !valuationEstimated ? endValue - startValue + flows.reduce((sum, f) => sum + f.amount, 0) : null,
      irrPct: status === "ok" && !valuationEstimated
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
      return (nearestPmsStatements && assetClass === "PMS" ? aggregateStatementPeriodRows : aggregatePeriodRows)(
        investments.filter((r) => r.assetClass === assetClass && r.currency === currency),
        assetClass,
        currency,
        openingDate,
        endDate,
        true,
      );
    })
    .sort((a, b) => a.assetClass.localeCompare(b.assetClass) || a.currency.localeCompare(b.currency));

  const currencyKeys = Array.from(new Set(investments.map((r) => r.currency)));
  const totals = currencyKeys
    .map((currency) => (nearestPmsStatements ? aggregateStatementPeriodRows : aggregatePeriodRows)(
      investments.filter((r) => r.currency === currency), "ALL", currency, openingDate, endDate,
      true))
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
  };
}

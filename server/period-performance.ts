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

// ─── Inputs ──────────────────────────────────────────────────────────────────

export interface PeriodSnapshot {
  id: string;
  portfolioId?: string | null;
  asOfDate: string; // raw text from DB — ISO or dd-MMM-yyyy
  createdAt: Date | string;
  totalValue?: number | null;
}

export interface PeriodTradeTxn {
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
  /** PMS statements are monthly; allow an older boundary statement, disclosed. */
  maxPmsSnapshotAgeDays?: number;
  maxSnapshotAgeDays?: number;
}

// ─── Outputs ─────────────────────────────────────────────────────────────────

export interface PeriodCashFlow { date: string; amount: number }

export interface PeriodInvestmentRow {
  key: string;
  name: string;
  assetClass: string;
  currency: string;
  status: "ok" | "unavailable";
  reasons: string[];
  startValue: number | null;
  endValue: number | null;
  /** Actual dates the boundary values are as of (statement or price date). */
  startValuationDate: string | null;
  endValuationDate: string | null;
  invested: number;   // money put in during the period
  withdrawn: number;  // money taken out during the period
  gain: number | null;
  irrPct: number | null;
  flows: PeriodCashFlow[];
}

export interface PeriodAggregateRow {
  assetClass: string; // "ALL" for the combined row
  currency: string;
  startValue: number;
  endValue: number;
  invested: number;
  withdrawn: number;
  gain: number;
  irrPct: number | null;
  investmentCount: number;
  excludedCount: number;
  complete: boolean;
}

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
      values: Map<string, BoundaryHoldingValue>;
      names: Map<string, string>;
      currencies: Map<string, string>;
      /** Identities present in the statement that could not be valued. */
      failed: Map<string, string>;
    }
  | { status: "failed"; reason: string };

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
  } = options;
  const openingDate = addDaysIso(startDate, -1);
  const warnings = new Set<string>();
  const investments: PeriodInvestmentRow[] = [];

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
    if (snapshotDate < addDaysIso(boundary, -maxSnapshotAgeDays)) {
      return {
        status: "failed",
        reason: `${portfolio.name}: latest statement (${snapshotDate}) is more than ${maxSnapshotAgeDays} days before ${boundary}`,
      };
    }
    const holdings = (await getHoldings(snapshot.id)).filter((h) =>
      matchesEntity(h.entityId ?? portfolio.entityId, null) && h.quantity > 0);
    // A recorded trade between the statement date and the boundary means the
    // statement quantity is stale for that identity only.
    const tradedAfter = new Map<string, string>();
    for (const txn of scopedTxns) {
      if (txn.portfolioId !== portfolio.id) continue;
      const iso = isoTradeDate(txn.tradeDate) || "";
      if (iso > snapshotDate && iso <= boundary) {
        tradedAfter.set(identityOf(txn), txn.name);
      }
    }
    const values = new Map<string, BoundaryHoldingValue>();
    const names = new Map<string, string>();
    const currencies = new Map<string, string>();
    const failed = new Map<string, string>();
    for (const holding of holdings) {
      const identity = identityOf(holding);
      names.set(identity, holding.companyName);
      currencies.set(identity, currencyOf(portfolio, holding));
      if (tradedAfter.has(identity)) {
        failed.set(identity, `${holding.companyName}: traded after the ${snapshotDate} statement; value at ${boundary} is unknown`);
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
        failed.set(identity, `${holding.companyName}: no price available near ${boundary}`);
        continue;
      }
      if (failed.has(identity)) continue; // one unpriceable lot poisons the identity
      const existing = values.get(identity);
      values.set(identity, {
        value: (existing?.value || 0) + value,
        valuationDate: existing && existing.valuationDate < valuationDate ? existing.valuationDate : valuationDate,
      });
    }
    // Identities traded after the statement but absent from it (for example a
    // position opened between the statement date and the boundary) are also
    // unknown at this boundary — never assumed to be zero.
    for (const [identity, txnName] of Array.from(tradedAfter.entries())) {
      if (failed.has(identity)) continue;
      if (!names.has(identity)) {
        names.set(identity, txnName);
        currencies.set(identity, currencyOf(portfolio));
        failed.set(identity, `${txnName}: traded after the ${snapshotDate} statement; value at ${boundary} is unknown`);
      }
    }
    for (const identity of Array.from(failed.keys())) values.delete(identity);
    return { status: "ok", values, names, currencies, failed };
  };

  // Collect boundary values per identity per asset class.
  interface IdentityState {
    name: string;
    assetClass: string;
    currency: string;
    start: BoundaryHoldingValue | null;
    end: BoundaryHoldingValue | null;
    startKnown: boolean; // start boundary had a usable statement for its portfolios
    endKnown: boolean;
    reasons: Set<string>;
  }
  const identityStates = new Map<string, IdentityState>();
  const stateOf = (assetClass: string, identity: string, name: string, currency: string): IdentityState => {
    const key = `${assetClass}|${currency}|${identity}`;
    let state = identityStates.get(key);
    if (!state) {
      state = {
        name, assetClass, currency,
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
      // Identities present in the statement but unpriceable are unknown at
      // this boundary — never treated as zero.
      for (const [identity, reason] of Array.from(result.failed.entries())) {
        const state = stateOf(
          portfolio.type,
          identity,
          result.names.get(identity) || identity,
          result.currencies.get(identity) || currencyOf(portfolio),
        );
        if (which === "start") state.startKnown = false;
        else state.endKnown = false;
        state.reasons.add(reason);
        warnings.add(`${portfolio.name}: ${reason}`);
      }
      for (const [identity, boundaryValue] of Array.from(result.values.entries())) {
        const state = stateOf(
          portfolio.type,
          identity,
          result.names.get(identity) || identity,
          result.currencies.get(identity) || currencyOf(portfolio),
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
      const identities = other.status === "ok" ? Array.from(other.values.keys()) : [];
      const txnIdentities = scopedTxns
        .filter((txn) => txn.portfolioId === portfolio.id)
        .map((txn) => identityOf(txn));
      for (const identity of [...identities, ...txnIdentities]) {
        const name = other.status === "ok" ? (other.names.get(identity) || identity) : identity;
        const currency = other.status === "ok"
          ? (other.currencies.get(identity) || currencyOf(portfolio))
          : currencyOf(portfolio);
        const state = stateOf(portfolio.type, identity, name, currency);
        if (which === "start") state.startKnown = false;
        else state.endKnown = false;
        state.reasons.add(result.reason);
      }
    };
    markUnknown(startResult, "start");
    markUnknown(endResult, "end");
  }

  // Period trade flows per identity (buys negative, sells positive).
  const flowsByIdentity = new Map<string, PeriodCashFlow[]>();
  for (const txn of scopedTxns) {
    const assetClass = TRADE_ASSET_CLASS[(txn.assetType || "").toLowerCase()] || null;
    if (!assetClass) continue;
    const iso = isoTradeDate(txn.tradeDate);
    if (!iso || iso < startDate || iso > endDate) continue;
    if (txn.amount == null || !Number.isFinite(txn.amount)) continue;
    const currency = (txn.currency || "INR").toUpperCase();
    const identity = identityOf(txn);
    const key = `${assetClass}|${currency}|${identity}`;
    const charges = txn.charges != null && Number.isFinite(txn.charges) ? txn.charges : 0;
    // Forward rows: SELL = cash received net of charges, BUY = cash paid with
    // charges. Undo rows carry the inverse action with a negated amount and
    // the original (positive) charges, so their cash flow is the exact
    // negation of the forward formula applied to their own fields.
    const forward = txn.action === "SELL"
      ? txn.amount - charges
      : -(txn.amount + charges);
    const amount = txn.reversalOfTransactionId ? -forward : forward;
    if (!flowsByIdentity.has(key)) flowsByIdentity.set(key, []);
    flowsByIdentity.get(key)!.push({ date: iso, amount });
    // Trades on identities never seen in snapshots still deserve a row.
    if (!identityStates.has(key)) {
      stateOf(assetClass, identity, txn.name, currency);
    }
  }

  for (const [key, state] of Array.from(identityStates.entries())) {
    const identity = key.split("|").slice(2).join("|");
    const flows = (flowsByIdentity.get(key) || []).sort((a, b) => a.date.localeCompare(b.date));
    const invested = flows.reduce((sum, f) => sum + (f.amount < 0 ? -f.amount : 0), 0);
    const withdrawn = flows.reduce((sum, f) => sum + (f.amount > 0 ? f.amount : 0), 0);
    const reasons = Array.from(state.reasons);
    let status: "ok" | "unavailable" = "ok";
    let startValue: number | null = null;
    let endValue: number | null = null;

    if (!state.startKnown) {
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
    void identity;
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
      if (earliestFlow && earliestFlow.iso > openingDate && earliestFlow.type === "INVESTMENT") {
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
    const endValue = endSnap?.value ?? 0;
    const endAnchor = endSnap?.date ?? endDate;

    // Cash flows recorded inside the requested period but after the end
    // statement fall outside the measurable window — the IRR would silently
    // ignore real money movements, so the row is explicitly unavailable.
    if (status === "ok" && endAnchor < endDate) {
      const gapFlowCount = flowsAll.filter((f) =>
        f.iso > endAnchor && f.iso <= endDate &&
        (f.type === "INVESTMENT" || f.type === "WITHDRAWAL" || f.type === "DISTRIBUTION")).length;
      if (gapFlowCount > 0) {
        status = "unavailable";
        reasons.push(`${portfolio.name}: ${gapFlowCount} cash flow(s) recorded after its ${endAnchor} statement; the period up to ${endDate} cannot be measured`);
      }
    }

    const flows: PeriodCashFlow[] = flowsAll
      .filter((f) => f.iso > startAnchor && f.iso <= endAnchor)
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

  // ── Aggregates ──
  const aggregate = (rows: PeriodInvestmentRow[], assetClass: string, currency: string): PeriodAggregateRow => {
    const ok = rows.filter((r) => r.status === "ok");
    const startValue = ok.reduce((sum, r) => sum + (r.startValue || 0), 0);
    const endValue = ok.reduce((sum, r) => sum + (r.endValue || 0), 0);
    const invested = ok.reduce((sum, r) => sum + r.invested, 0);
    const withdrawn = ok.reduce((sum, r) => sum + r.withdrawn, 0);
    const gain = ok.reduce((sum, r) => sum + (r.gain || 0), 0);
    const cashFlows: { date: Date; amount: number }[] = [];
    for (const row of ok) {
      if ((row.startValue || 0) > 0) {
        cashFlows.push({ date: new Date(`${row.startValuationDate || openingDate}T00:00:00Z`), amount: -(row.startValue || 0) });
      }
      for (const flow of row.flows) {
        if (flow.amount !== 0) cashFlows.push({ date: new Date(`${flow.date}T00:00:00Z`), amount: flow.amount });
      }
      if ((row.endValue || 0) > 0) {
        cashFlows.push({ date: new Date(`${row.endValuationDate || endDate}T00:00:00Z`), amount: row.endValue || 0 });
      }
    }
    let irrPct: number | null = null;
    if (cashFlows.length >= 2) {
      const first = Math.min(...cashFlows.map((f) => f.date.getTime()));
      const last = Math.max(...cashFlows.map((f) => f.date.getTime()));
      if (last - first >= 24 * 3600 * 1000) {
        const rate = calculateXIRR(cashFlows);
        irrPct = rate == null || !isFinite(rate) ? null : rate * 100;
      }
    }
    return {
      assetClass,
      currency,
      startValue,
      endValue,
      invested,
      withdrawn,
      gain,
      irrPct,
      investmentCount: ok.length,
      excludedCount: rows.length - ok.length,
      complete: rows.length > 0 && ok.length === rows.length,
    };
  };

  const classKeys = Array.from(new Set(investments.map((r) => `${r.assetClass}|${r.currency}`)));
  const assetClasses = classKeys
    .map((key) => {
      const [assetClass, currency] = key.split("|");
      return aggregate(
        investments.filter((r) => r.assetClass === assetClass && r.currency === currency),
        assetClass,
        currency,
      );
    })
    .sort((a, b) => a.assetClass.localeCompare(b.assetClass) || a.currency.localeCompare(b.currency));

  const currencyKeys = Array.from(new Set(investments.map((r) => r.currency)));
  const totals = currencyKeys
    .map((currency) => aggregate(investments.filter((r) => r.currency === currency), "ALL", currency))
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

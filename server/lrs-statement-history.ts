import { addDaysIso, parseSnapshotAsOf } from "./gains-statement";
import { assetDateToIso } from "@shared/asset-date";
export { nearestStatementDate as nearestLrsStatementDate } from "@shared/statement-date";

type Portfolio = { id: string; name: string; entityId?: string | null };
type Snapshot = {
  id: string;
  portfolioId?: string | null;
  asOfDate: string;
  sourceName?: string | null;
  createdAt: Date | string;
};
type Holding = {
  companyName?: string | null;
  quantity?: number | null;
  currentValue?: number | null;
  currency?: string | null;
  rawRowJson?: unknown;
  ticker?: string | null;
  isin?: string | null;
  schemeCode?: string | null;
  securityId?: string | null;
};
type Fx = { status: string; rateToInr: number | null; date: string | null };
type MarketMark = { marketValue: number; priceDate: string };

export function lrsBridgeMonthEnd(date: string): string {
  if (addDaysIso(date, 1).slice(0, 7) !== date.slice(0, 7)) return date;
  return addDaysIso(`${date.slice(0, 7)}-01`, -1);
}

function finiteAmount(value: unknown): number | null {
  return (typeof value === "number" || (typeof value === "string" && value.trim()))
    && Number.isFinite(Number(value)) ? Number(value) : null;
}

function elnFace(holding: Holding, raw: Record<string, unknown>): number | null {
  const explicit = finiteAmount(raw.nativeFaceValue ?? raw.nativeNotional);
  if (explicit != null && explicit > 0) return explicit;
  // Older DBS notes retain their nominal quantity and native cost instead of
  // a separate face value field. Only use nominal when par cost corroborates it.
  const nominal = finiteAmount(holding.quantity);
  const cost = finiteAmount(raw.nativePurchaseValue);
  return raw.sourceKind === "dbs-investment-statement" && nominal != null && nominal > 0 &&
    cost != null && Math.abs(nominal - cost) < 0.01 ? nominal : null;
}

export function lrsStatementDates(snapshots: readonly Snapshot[]): string[] {
  return [...new Set(snapshots
    .filter(s => s.sourceName?.startsWith("DBS Investment Statement:"))
    .map(s => parseSnapshotAsOf(s.asOfDate))
    .filter((date): date is string => !!date))].sort();
}

type HoldingLoader =
  | { getHoldings: (snapshotId: string) => Promise<readonly Holding[]>; getSelectedHoldings?: never }
  | { getSelectedHoldings: (snapshotIds: string[]) => Promise<ReadonlyMap<string, readonly Holding[]>>; getHoldings?: never };

export async function buildLrsStatementBridge(input: HoldingLoader & {
  portfolios: readonly Portfolio[];
  snapshots: readonly Snapshot[];
  from: string;
  to: string;
  getFx: (currency: string, date: string) => Promise<Fx>;
  policy?: "month-end";
  valueHolding?: (holding: Holding, portfolio: Portfolio, date: string) => Promise<MarketMark | null>;
}) {
  const { portfolios, snapshots, from, to, getHoldings, getFx } = input;
  const portfolioById = new Map(portfolios.map(p => [p.id, p]));
  // A re-upload of the same quarter/classification supersedes only that
  // quarter's extracted evidence. It never replaces another quarter.
  const chosen = new Map<string, Snapshot>();
  const monthEnd = input.policy === "month-end";
  const openingCutoff = monthEnd ? lrsBridgeMonthEnd(from) : from;
  const closingCutoff = monthEnd ? lrsBridgeMonthEnd(to) : to;
  const ownerStatementDates = new Map<string, string>();
  if (monthEnd) {
    for (const snapshot of snapshots) {
      const portfolio = portfolioById.get(snapshot.portfolioId || "");
      const date = parseSnapshotAsOf(snapshot.asOfDate);
      if (!portfolio || !date || !snapshot.sourceName?.startsWith("DBS Investment Statement:") ||
          lrsBridgeMonthEnd(date) !== date) continue;
      for (const cutoff of [openingCutoff, closingCutoff]) {
        if (date > cutoff) continue;
        const key = `${portfolio.entityId || ""}\u0000${cutoff}`;
        if (date > (ownerStatementDates.get(key) || "")) ownerStatementDates.set(key, date);
      }
    }
  }
  for (const snapshot of snapshots) {
    if (!snapshot.sourceName?.startsWith("DBS Investment Statement:")) continue;
    const date = parseSnapshotAsOf(snapshot.asOfDate);
    const portfolio = portfolioById.get(snapshot.portfolioId || "");
    if (!date || !portfolio) continue;
    const boundaries = monthEnd
      ? [
        ...(date === ownerStatementDates.get(`${portfolio.entityId || ""}\u0000${openingCutoff}`) ? [from] : []),
        ...(date === ownerStatementDates.get(`${portfolio.entityId || ""}\u0000${closingCutoff}`) ? [to] : []),
      ]
      : date === from || date === to ? [date] : [];
    for (const boundary of boundaries) {
      const key = `${portfolio.entityId || ""}\u0000${portfolio.name}\u0000${boundary}`;
      const prior = chosen.get(key);
      if (!prior || new Date(snapshot.createdAt).getTime() > new Date(prior.createdAt).getTime()) {
        chosen.set(key, snapshot);
      }
    }
  }

  const fxCache = new Map<string, Promise<Fx>>();
  const selectedIds = [...new Set([...chosen.values()].map(snapshot => snapshot.id))];
  const holdingsBySnapshot = getHoldings
    ? new Map(await Promise.all(selectedIds.map(async id => [id, await getHoldings(id)] as const)))
    : selectedIds.length ? await input.getSelectedHoldings(selectedIds) : new Map<string, readonly Holding[]>();
  const valueSnapshot = async (snapshot: Snapshot, boundary: string) => {
    const date = parseSnapshotAsOf(snapshot.asOfDate)!;
    const fxBoundary = monthEnd ? from : date;
    let value = 0;
    const reasons: string[] = [];
    const positions: Array<{
      name: string; quantity: number | null; currency: string; nativeValue: number | null;
      valueInr: number | null; fxRate: number | null; fxDate: string | null;
      markDate: string; markSource: "statement" | "market" | "eln-face";
    }> = [];
    const holdings = holdingsBySnapshot.get(snapshot.id) || [];
    if (monthEnd && !holdings.length) reasons.push(`No position data found in the ${date} statement section`);
    await Promise.all(holdings.map(async holding => {
      const raw = holding.rawRowJson && typeof holding.rawRowJson === "object"
        ? holding.rawRowJson as Record<string, unknown> : {};
      const currency = String(raw.nativeCurrency || holding.currency || "INR").toUpperCase();
      let native = finiteAmount(currency === "INR" && raw.nativeCurrentValue == null
        ? holding.currentValue : raw.nativeCurrentValue);
      let markDate = date;
      let markSource: "statement" | "market" | "eln-face" = "statement";
      const name = holding.companyName || "Holding";
      if (monthEnd && /^\s*(?:equity[\s-]+linked note|ELN)\b/i.test(name)) {
        const maturity = assetDateToIso(typeof raw.maturityDate === "string" ? raw.maturityDate : null) || assetDateToIso(
          name.match(/(?:maturity|mat\.?)\s*date[\s:]+(\d{1,2}[-/ ][a-z]{3,4}[-/ ]\d{4}|\d{4}-\d{2}-\d{2})/i)?.[1]?.replace(/[ /]/g, "-"),
        );
        if (maturity && boundary < maturity) {
          native = raw.nativeCurrency ? elnFace(holding, raw) : null;
          markSource = "eln-face";
          if (native == null) reasons.push(`${name}: documented native face value unavailable`);
        } else {
          // A carried pre-maturity note is not evidence of a paid redemption.
          native = null;
          reasons.push(`${name}: ${maturity ? "maturity reached; dated settlement evidence is needed" : "maturity date unavailable"}`);
        }
      } else if (monthEnd && input.valueHolding && raw.nativeCurrency) {
        const market = await input.valueHolding(holding, portfolioById.get(snapshot.portfolioId!)!, boundary)
          .catch(() => null);
        if (market && Number.isFinite(market.marketValue) && market.marketValue > 0 &&
          market.priceDate >= date && market.priceDate <= boundary) {
          native = market.marketValue;
          markDate = market.priceDate;
          markSource = "market";
        }
      }
      const position = {
        name,
        quantity: holding.quantity ?? null,
        currency,
        nativeValue: native == null || !Number.isFinite(Number(native)) ? null : Number(native),
        valueInr: null as number | null,
        fxRate: null as number | null,
        fxDate: null as string | null,
        markDate, markSource,
      };
      positions.push(position);
      if (native == null || !Number.isFinite(Number(native))) {
        if (markSource === "statement" && !reasons.some(reason => reason.startsWith(`${name}:`))) {
          reasons.push(`${name}: native statement value unavailable`);
        }
        return;
      }
      if (currency === "INR") {
        value += Number(native);
        position.valueInr = Number(native);
        position.fxRate = 1;
        position.fxDate = fxBoundary;
        return;
      }
      const key = `${currency}:${fxBoundary}`;
      if (!fxCache.has(key)) fxCache.set(key, getFx(currency, fxBoundary));
      const fx = await fxCache.get(key)!;
      if (fx.status !== "available" || fx.rateToInr == null || !fx.date || fx.date > fxBoundary) {
        reasons.push(`${currency}/INR dated rate unavailable for ${fxBoundary}`);
        return;
      }
      position.valueInr = Number(native) * fx.rateToInr;
      position.fxRate = fx.rateToInr;
      position.fxDate = fx.date;
      value += position.valueInr;
    }));
    positions.sort((a, b) => a.name.localeCompare(b.name));
    return { value: reasons.length ? null : value, reasons: [...new Set(reasons)].sort(), holdings: holdings.length, positions };
  };

  // Select an owner's dated statement as a set; do not resurrect a section
  // from an older report alongside the same owner's newer statement.
  const groupKeys = new Set([...chosen.keys()].map(key => key.slice(0, key.lastIndexOf("\u0000"))));
  const groups = await Promise.all([...groupKeys].sort().map(async key => {
    const [entityId, name] = key.split("\u0000");
    const startSnapshot = chosen.get(`${key}\u0000${from}`);
    const endSnapshot = chosen.get(`${key}\u0000${to}`);
    const [start, end] = await Promise.all([
      startSnapshot ? valueSnapshot(startSnapshot, from) : null,
      endSnapshot ? valueSnapshot(endSnapshot, to) : null,
    ]);
    const reasons = [
      ...(!startSnapshot ? [`No ${monthEnd ? "month-end DBS statement on or before " + openingCutoff : from + " DBS statement"} for this section`] : start?.reasons || []),
      ...(!endSnapshot ? [`No ${monthEnd ? "month-end DBS statement on or before " + closingCutoff : to + " DBS statement"} for this section`] : end?.reasons || []),
    ];
    return {
      entityId: entityId || null, name,
      startValueInr: start?.value ?? null,
      endValueInr: end?.value ?? null,
      startHoldings: start?.holdings ?? null,
      endHoldings: end?.holdings ?? null,
      startPositions: start?.positions || [],
      endPositions: end?.positions || [],
      startStatementDate: startSnapshot ? parseSnapshotAsOf(startSnapshot.asOfDate) : null,
      endStatementDate: endSnapshot ? parseSnapshotAsOf(endSnapshot.asOfDate) : null,
      changeInr: reasons.length === 0 ? end!.value! - start!.value! : null,
      reasons,
    };
  }));
  groups.sort((a, b) => a.name.localeCompare(b.name) || (a.entityId || "").localeCompare(b.entityId || ""));
  const complete = groups.length > 0 && groups.every(group => group.reasons.length === 0);
  return {
    from, to, groups, complete,
    startValueInr: complete ? groups.reduce((sum, group) => sum + group.startValueInr!, 0) : null,
    endValueInr: complete ? groups.reduce((sum, group) => sum + group.endValueInr!, 0) : null,
    changeInr: complete ? groups.reduce((sum, group) => sum + group.changeInr!, 0) : null,
    note: monthEnd
      ? "Estimated DBS value bridge at fixed opening exchange rates. Dated market prices are used where verified. Other values use the latest available month-end statement on or before each cutoff. ELNs use documented face value before maturity. A new statement can change positions or balances; this is not investment gain or XIRR."
      : "Change is between dated DBS statement marks. It is not investment gain: transactions, market movement and FX movement are not separated without complete dated cash-flow evidence.",
  };
}
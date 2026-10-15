import { parseSnapshotAsOf } from "./gains-statement";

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
};
type Fx = { status: string; rateToInr: number | null; date: string | null };

/** Nearest saved observation, with the earlier statement winning an equal-distance tie. */
export function nearestLrsStatementDate(dates: readonly string[], requested: string): string | null {
  const target = Date.parse(`${requested}T00:00:00Z`);
  if (!Number.isFinite(target)) return null;
  let nearest: string | null = null;
  let distance = Infinity;
  for (const date of dates) {
    const gap = Math.abs(Date.parse(`${date}T00:00:00Z`) - target);
    if (gap < distance || (gap === distance && (nearest === null || date < nearest))) {
      nearest = date;
      distance = gap;
    }
  }
  return nearest;
}

export function lrsStatementDates(snapshots: readonly Snapshot[]): string[] {
  return [...new Set(snapshots
    .filter(s => s.sourceName?.startsWith("DBS Investment Statement:"))
    .map(s => parseSnapshotAsOf(s.asOfDate))
    .filter((date): date is string => !!date))].sort();
}

export async function buildLrsStatementBridge(input: {
  portfolios: readonly Portfolio[];
  snapshots: readonly Snapshot[];
  from: string;
  to: string;
  getHoldings: (snapshotId: string) => Promise<readonly Holding[]>;
  getFx: (currency: string, date: string) => Promise<Fx>;
}) {
  const { portfolios, snapshots, from, to, getHoldings, getFx } = input;
  const portfolioById = new Map(portfolios.map(p => [p.id, p]));
  // A re-upload of the same quarter/classification supersedes only that
  // quarter's extracted evidence. It never replaces another quarter.
  const chosen = new Map<string, Snapshot>();
  for (const snapshot of snapshots) {
    if (!snapshot.sourceName?.startsWith("DBS Investment Statement:")) continue;
    const date = parseSnapshotAsOf(snapshot.asOfDate);
    const portfolio = portfolioById.get(snapshot.portfolioId || "");
    if (!date || (date !== from && date !== to) || !portfolio) continue;
    const key = `${portfolio.entityId || ""}\u0000${portfolio.name}\u0000${date}`;
    const prior = chosen.get(key);
    if (!prior || new Date(snapshot.createdAt).getTime() > new Date(prior.createdAt).getTime()) {
      chosen.set(key, snapshot);
    }
  }

  const fxCache = new Map<string, Promise<Fx>>();
  const valueSnapshot = async (snapshot: Snapshot) => {
    const date = parseSnapshotAsOf(snapshot.asOfDate)!;
    let value = 0;
    const reasons: string[] = [];
    const positions: Array<{
      name: string; quantity: number | null; currency: string; nativeValue: number | null;
      valueInr: number | null; fxRate: number | null; fxDate: string | null;
    }> = [];
    const holdings = await getHoldings(snapshot.id);
    for (const holding of holdings) {
      const raw = holding.rawRowJson && typeof holding.rawRowJson === "object"
        ? holding.rawRowJson as Record<string, unknown> : {};
      const currency = String(raw.nativeCurrency || holding.currency || "INR").toUpperCase();
      const native = currency === "INR" && raw.nativeCurrentValue == null
        ? holding.currentValue : raw.nativeCurrentValue;
      const position = {
        name: holding.companyName || "Holding",
        quantity: holding.quantity ?? null,
        currency,
        nativeValue: native == null || !Number.isFinite(Number(native)) ? null : Number(native),
        valueInr: null as number | null,
        fxRate: null as number | null,
        fxDate: null as string | null,
      };
      positions.push(position);
      if (native == null || !Number.isFinite(Number(native))) {
        reasons.push(`${holding.companyName || "Holding"}: native statement value unavailable`);
        continue;
      }
      if (currency === "INR") {
        value += Number(native);
        position.valueInr = Number(native);
        position.fxRate = 1;
        position.fxDate = date;
        continue;
      }
      const key = `${currency}:${date}`;
      if (!fxCache.has(key)) fxCache.set(key, getFx(currency, date));
      const fx = await fxCache.get(key)!;
      if (fx.status !== "available" || fx.rateToInr == null || !fx.date || fx.date > date) {
        reasons.push(`${currency}/INR dated rate unavailable for ${date}`);
        continue;
      }
      position.valueInr = Number(native) * fx.rateToInr;
      position.fxRate = fx.rateToInr;
      position.fxDate = fx.date;
      value += position.valueInr;
    }
    return { value: reasons.length ? null : value, reasons: [...new Set(reasons)], holdings: holdings.length, positions };
  };

  const groups = [];
  const groupKeys = new Set([...chosen.keys()].map(key => key.slice(0, key.lastIndexOf("\u0000"))));
  for (const key of [...groupKeys].sort()) {
    const [entityId, name] = key.split("\u0000");
    const startSnapshot = chosen.get(`${key}\u0000${from}`);
    const endSnapshot = chosen.get(`${key}\u0000${to}`);
    const start = startSnapshot ? await valueSnapshot(startSnapshot) : null;
    const end = endSnapshot ? await valueSnapshot(endSnapshot) : null;
    const reasons = [
      ...(!startSnapshot ? [`No ${from} DBS statement for this section`] : start?.reasons || []),
      ...(!endSnapshot ? [`No ${to} DBS statement for this section`] : end?.reasons || []),
    ];
    groups.push({
      entityId: entityId || null, name,
      startValueInr: start?.value ?? null,
      endValueInr: end?.value ?? null,
      startHoldings: start?.holdings ?? null,
      endHoldings: end?.holdings ?? null,
      startPositions: start?.positions || [],
      endPositions: end?.positions || [],
      changeInr: reasons.length === 0 ? end!.value! - start!.value! : null,
      reasons,
    });
  }
  const complete = groups.length > 0 && groups.every(group => group.reasons.length === 0);
  return {
    from, to, groups, complete,
    startValueInr: complete ? groups.reduce((sum, group) => sum + group.startValueInr!, 0) : null,
    endValueInr: complete ? groups.reduce((sum, group) => sum + group.endValueInr!, 0) : null,
    changeInr: complete ? groups.reduce((sum, group) => sum + group.changeInr!, 0) : null,
    note: "Change is between dated DBS statement marks. It is not investment gain: transactions, market movement and FX movement are not separated without complete dated cash-flow evidence.",
  };
}
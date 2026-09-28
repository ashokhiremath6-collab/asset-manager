import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
import type { DatedFxResult } from "./dated-fx";

type FxLookup = (currency: string, date: string) => Promise<DatedFxResult>;
type Mark = { value: number | null; date: string | null; rate: number | null; fxDate: string | null };

export async function buildDatedInrBridge(
  report: DashboardBridgeInput,
  getFx: FxLookup,
) {
  const rates = new Map<string, Promise<DatedFxResult>>();
  const lookup = (currency: string, date: string) => {
    const key = `${currency}:${date}`;
    if (!rates.has(key)) rates.set(key, getFx(currency, date));
    return rates.get(key)!;
  };
  const mark = async (value: number | null, currency: string, date: string | null): Promise<Mark> => {
    if (value == null || !Number.isFinite(value)) return { value: null, date, rate: null, fxDate: null };
    if (value === 0) return { value: 0, date, rate: currency === "INR" ? 1 : null, fxDate: null };
    if (!date) return { value: null, date: null, rate: null, fxDate: null };
    if (currency === "INR") return { value, date, rate: 1, fxDate: date };
    const fx = await lookup(currency, date);
    if (fx.status !== "available" || !fx.rateToInr || !Number.isFinite(fx.rateToInr) ||
        fx.rateToInr <= 0 || !fx.date || fx.date > date)
      return { value: null, date, rate: null, fxDate: null };
    return { value: value * fx.rateToInr, date, rate: fx.rateToInr, fxDate: fx.date };
  };

  const rows = await Promise.all(report.investments.map(async row => {
    const currency = row.currency.toUpperCase();
    const [opening, closing] = await Promise.all([
      mark(row.startValue, currency, row.startValuationDate),
      mark(row.endValue, currency, row.endValuationDate),
    ]);
    const reasons = [...row.reasons];
    if (row.status === "ok" && opening.value == null)
      reasons.push(`${row.name}: no verified ${currency}/INR rate or valuation date for the opening mark`);
    if (row.status === "ok" && closing.value == null)
      reasons.push(`${row.name}: no verified ${currency}/INR rate or valuation date for the closing mark`);
    const available = row.status === "ok" && opening.value != null && closing.value != null;
    return {
      key: row.key, name: row.name, assetClass: row.assetClass,
      sourceCurrency: currency, status: available ? "ok" as const : "unavailable" as const,
      reasons, startValue: available ? opening.value : null,
      endValue: available ? closing.value : null,
      change: available ? closing.value! - opening.value! : null,
      startFx: { requestedDate: opening.date, date: opening.fxDate, rate: opening.rate },
      endFx: { requestedDate: closing.date, date: closing.fxDate, rate: closing.rate },
    };
  }));

  const groups = [...new Set([
    ...report.assetClasses.map(row => row.assetClass),
    ...report.excludedAssetClasses.map(row => row.assetClass),
  ])];
  const aggregate = (groupRows: typeof rows, allRows: typeof rows) => {
    const available = groupRows.filter(row => row.status === "ok");
    return {
      startValue: available.length ? available.reduce((sum, row) => sum + row.startValue!, 0) : null,
      endValue: available.length ? available.reduce((sum, row) => sum + row.endValue!, 0) : null,
      change: available.length && allRows.length === available.length
        ? available.reduce((sum, row) => sum + row.change!, 0) : null,
      complete: allRows.length > 0 && allRows.length === available.length,
      availableCount: available.length,
      excludedCount: allRows.length - available.length,
    };
  };
  const classes = groups.map(assetClass => {
    const source = rows.filter(row => row.assetClass === assetClass);
    const excluded = report.excludedAssetClasses.filter(row => row.assetClass === assetClass);
    const summary = aggregate(source, source);
    return {
      assetClass, ...summary,
      complete: summary.complete && excluded.length === 0,
      change: summary.complete && excluded.length === 0 ? summary.change : null,
      reasons: excluded.map(row => row.reason),
      rows: source,
    };
  });
  const total = aggregate(rows, rows);
  const sourceComplete = report.assetClasses.length > 0 && report.totals.length > 0 &&
    report.assetClasses.every(row => row.complete) &&
    report.totals.every(row => row.complete) &&
    report.excludedAssetClasses.length === 0;
  return {
    currency: "INR" as const,
    openingDate: report.openingDate,
    endDate: report.endDate,
    classes,
    total: {
      ...total,
      complete: total.complete && sourceComplete,
      change: total.complete && sourceComplete ? total.change : null,
    },
    note: "Each non-INR valuation is converted at its own valuation date using a verified rate on or before that date (within seven days). Change is closing minus opening, including cash movements and FX; it is not investment gain.",
  };
}
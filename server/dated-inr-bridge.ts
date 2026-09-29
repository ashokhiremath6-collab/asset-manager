import type { DashboardBridgeInput } from "@shared/dashboard-bridge";
import type { DatedFxResult } from "./dated-fx";

type FxLookup = (currency: string, date: string) => Promise<DatedFxResult>;
type Mark = { value: number | null; date: string | null; rate: number | null; fxDate: string | null };

const paise = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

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
    if (currency === "INR") return { value: paise(value), date, rate: 1, fxDate: date };
    const fx = await lookup(currency, date);
    if (fx.status !== "available" || !fx.rateToInr || !Number.isFinite(fx.rateToInr) ||
        fx.rateToInr <= 0 || !fx.date || fx.date > date)
      return { value: null, date, rate: null, fxDate: null };
    return { value: paise(value * fx.rateToInr), date, rate: fx.rateToInr, fxDate: fx.date };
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
      valuationEstimated: row.valuationEstimated === true,
      startValuationDate: row.startValuationDate,
      endValuationDate: row.endValuationDate,
      reasons, startValue: available ? opening.value : null,
      endValue: available ? closing.value : null,
      change: available ? paise(closing.value! - opening.value!) : null,
      startFx: { requestedDate: opening.date, date: opening.fxDate, rate: opening.rate },
      endFx: { requestedDate: closing.date, date: closing.fxDate, rate: closing.rate },
    };
  }));

  const groups = [...new Set([
    ...report.assetClasses.map(row => row.assetClass),
    ...report.excludedAssetClasses.map(row => row.assetClass),
    ...rows.map(row => row.assetClass),
  ])];
  const aggregate = (groupRows: typeof rows, allRows: typeof rows) => {
    const available = groupRows.filter(row => row.status === "ok");
    return {
      startValue: available.length ? paise(available.reduce((sum, row) => sum + row.startValue!, 0)) : null,
      endValue: available.length ? paise(available.reduce((sum, row) => sum + row.endValue!, 0)) : null,
      change: available.length && allRows.length === available.length
        ? paise(available.reduce((sum, row) => sum + row.change!, 0)) : null,
      complete: allRows.length > 0 && allRows.length === available.length,
      availableCount: available.length,
      excludedCount: allRows.length - available.length,
      estimatedCount: available.filter(row => row.valuationEstimated).length,
    };
  };
  const classes = groups.map(assetClass => {
    const source = rows.filter(row => row.assetClass === assetClass);
    const excluded = report.excludedAssetClasses.filter(row => row.assetClass === assetClass);
    const sourceAggregate = report.assetClasses.find(row => row.assetClass === assetClass);
    const summary = aggregate(source, source);
    return {
      assetClass, ...summary,
      complete: summary.complete && sourceAggregate?.complete !== false && excluded.length === 0,
      change: summary.complete && sourceAggregate?.complete !== false && excluded.length === 0
        ? summary.change : null,
      reasons: [
        ...excluded.map(row => row.reason),
        ...(source.length === 0 ? ["No investment rows available for this asset class"] : []),
      ],
      rows: source,
    };
  });
  const total = aggregate(rows, rows);
  const hasExcludedClass = report.excludedAssetClasses.length > 0;
  const classRows = classes.filter(row => row.startValue != null || row.endValue != null);
  const totalStart = classRows.length
    ? paise(classRows.reduce((sum, row) => sum + row.startValue!, 0)) : null;
  const totalEnd = classRows.length
    ? paise(classRows.reduce((sum, row) => sum + row.endValue!, 0)) : null;
  const totalComplete = groups.length > 0 && classes.every(row => row.complete) &&
    rows.every(row => row.status === "ok") && !hasExcludedClass &&
    report.assetClasses.length > 0 && report.totals.length > 0 &&
    report.assetClasses.every(row => row.complete) &&
    report.totals.every(row => row.complete);
  const totalChange = totalComplete && totalStart != null && totalEnd != null
    ? paise(classRows.reduce((sum, row) => sum + row.change!, 0)) : null;
  return {
    currency: "INR" as const,
    openingDate: report.openingDate,
    endDate: report.endDate,
    classes,
    total: {
      ...total,
      startValue: totalStart,
      endValue: totalEnd,
      complete: totalComplete,
      change: totalChange,
      estimatedCount: rows.filter(row => row.status === "ok" && row.valuationEstimated).length,
    },
    note: "Each non-INR valuation is converted at its own valuation date using a verified rate on or before that date (within seven days). Change is closing minus opening, including cash movements and FX; it is not investment gain.",
  };
}
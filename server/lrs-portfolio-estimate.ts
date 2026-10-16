import type { DashboardBridgeInput } from "../shared/dashboard-bridge";
import type { PeriodInvestmentRow } from "../shared/period-report";
import { parseSnapshotAsOf } from "./gains-statement";
import { registerEstimateFrom } from "./manual-asset-ledger";
import { resolveInvestmentCurrency } from "../shared/investment-currency";

type CurrentLrsRow = {
  id: string; name: string; portfolioId: string; portfolioName?: string | null;
  entityId?: string | null; entityName?: string | null; currency?: string | null;
  currentValue?: number | null; nativeCurrentValue?: number | null;
  currentValueInr?: number | null;
  nativeValueReviewReason?: string | null; purchaseDate?: string | null;
  valuationDate?: string | null; asOfDate?: string | null;
  rawRowJson?: unknown;
};
const nameKey = (value: string) => value.trim().toUpperCase().replace(/\s+/g, " ");
const scopeKey = (entity: string | null | undefined, account: string | null | undefined, name: string) =>
  JSON.stringify([entity || null, account || null, nameKey(name)]);
const validAmount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

/**
 * Dashboard black-box estimate only. Current inventory comes from the SAME
 * canonical register as Dashboard wealth, never a second sum of DBS and
 * superseded Wealth Register snapshots. Keep uniquely matched dated marks;
 * missing marks may use the user's disclosed unchanged-value assumption.
 */
export function connectLrsPortfolioEstimate(
  report: DashboardBridgeInput, current: readonly CurrentLrsRow[], today: string,
  matches: (id?: string | null, name?: string | null) => boolean,
) {
  const historical = report.investments.filter(row => row.assetClass === "FOREIGN_STOCKS" &&
    matches(row.entityId, row.entityName));
  const byScope = new Map<string, PeriodInvestmentRow[]>();
  for (const row of historical) {
    const key = scopeKey(row.entityId, row.accountId, row.name);
    byScope.set(key, [...(byScope.get(key) || []), row]);
  }
  const scoped = current.filter(row => matches(row.entityId, row.entityName));
  const currentKeys = new Set(scoped.map(row => scopeKey(row.entityId, row.portfolioId, row.name)));
  const multiplicity = new Map<string, number>();
  for (const row of scoped) {
    const key = scopeKey(row.entityId, row.portfolioId, row.name);
    multiplicity.set(key, (multiplicity.get(key) || 0) + 1);
  }
  const rows: PeriodInvestmentRow[] = scoped.map(row => {
    const key = scopeKey(row.entityId, row.portfolioId, row.name);
    const candidates = byScope.get(key) || [];
    // Never match names across portfolios/owners, or collapse multiple accounts.
    const source = candidates.length === 1 && multiplicity.get(key) === 1 ? candidates[0] : undefined;
    const nativeCurrency = resolveInvestmentCurrency(row);
    // Some older Wealth Register observations have a genuine INR mark but no
    // native mark. The approved black-box approximation can retain that INR
    // amount unchanged; it must NOT invent native units or multiply it by FX.
    const inrOnly = row.nativeCurrentValue == null &&
      /^INR-only statement value; /.test(row.nativeValueReviewReason || "") &&
      row.currency?.toUpperCase() === "INR" && nativeCurrency != null &&
      nativeCurrency !== "INR" && validAmount(row.currentValueInr);
    const currency = inrOnly ? "INR" : nativeCurrency || "";
    const amount = inrOnly ? row.currentValueInr : row.nativeCurrentValue ??
      (currency === String(row.currency || "").toUpperCase() ? row.currentValue : null);
    const reasons: string[] = [];
    if (!/^[A-Z]{3}$/.test(currency)) reasons.push("Canonical LRS valuation currency is invalid.");
    if (!validAmount(amount)) reasons.push("Canonical LRS native valuation is missing or invalid.");
    if (row.nativeValueReviewReason && !inrOnly) reasons.push(row.nativeValueReviewReason);
    if (source?.reasons.some(reason => /conflict|attribution changed|different owner|mixed currenc/i.test(reason)))
      reasons.push(...source.reasons);
    const independent = !!source && (source.status === "ok" || source.boundaryValuesIndependent === true) &&
      source.currency === currency && reasons.length === 0;
    const mark = (side: "start" | "end") => {
      const value = source?.[`${side}Value`];
      const date = source?.[`${side}ValuationDate`];
      return independent && validAmount(value) && !!parseSnapshotAsOf(date || "") && date! <= today
        ? { value, date: date! } : null;
    };
    const sourceDate = parseSnapshotAsOf(row.valuationDate || row.asOfDate || "");
    const canonicalMark = (boundary: string) => reasons.length === 0 &&
      validAmount(amount) && sourceDate && sourceDate <= boundary
        ? { value: amount, date: sourceDate } : null;
    const start = mark("start") ?? canonicalMark(report.openingDate);
    const end = mark("end") ?? canonicalMark(report.endDate);
    const fallback = registerEstimateFrom(amount, today, !!sourceDate && sourceDate <= today,
      reasons, [], row.purchaseDate);
    // These are value observations, not investment cash flows. Dated FX is
    // applied later by the INR bridge; upload-day INR is never converted twice.
    return {
      key: `lrs-register:${row.id}`, name: row.name, assetClass: "FOREIGN_STOCKS",
      currency: currency || "INR", entityId: row.entityId || null, entityName: row.entityName || null,
      accountId: row.portfolioId, accountName: row.portfolioName || null,
      status: start && end ? "ok" : "unavailable", boundaryValuesIndependent: reasons.length === 0,
      startValue: start?.value ?? null, endValue: end?.value ?? null,
      startValuationDate: start?.date ?? null, endValuationDate: end?.date ?? null,
      reasons: [...reasons, ...(inrOnly ? [
        `${row.name}: INR-only unchanged-value estimate. Native ${nativeCurrency} valuation is unavailable; the saved INR mark is used without FX conversion. This does not establish a verified native-currency valuation.`,
      ] : [])], registerEstimate: fallback, invested: 0, withdrawn: 0,
      gain: null, irrPct: null, flows: [],
    };
  });
  // Explicitly evidenced full exits remain part of the opening portfolio even
  // though no current register row exists. Absence alone never proves a sale.
  const exits = historical.filter(row =>
    !currentKeys.has(scopeKey(row.entityId, row.accountId, row.name)) &&
    row.status === "ok" && validAmount(row.startValue) && row.startValue > 0 &&
    row.endValue === 0 && row.withdrawn > 0 &&
    row.flows.some(flow => flow.amount > 0));
  report.investments = [
    ...report.investments.filter(row => row.assetClass !== "FOREIGN_STOCKS"), ...rows, ...exits,
  ];
  report.excludedAssetClasses = report.excludedAssetClasses.filter(row => row.assetClass !== "FOREIGN_STOCKS");
}

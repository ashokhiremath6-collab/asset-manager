import { calculateXIRR } from "./xirr";
import { navWorkingDayAge } from "./india-nav-working-days";

export type MfPortfolioPosition = {
  id: string;
  companyName: string;
  entityId?: string | null;
  entityName: string;
  portfolioId: string;
  isin?: string | null;
  currency: string;
  closed?: boolean;
  valuationDate: string | null;
  flows: Array<{ date: string; amount: number }> | null;
  ledgerIds: string[];
  reason: string | null;
};

export function calculateMfPortfolioXirr(positions: MfPortfolioPosition[], now = new Date()) {
  const unavailable = (reason: string) => ({ status: "unavailable" as const, value: null, reason,
    description: reason, positionCount: positions.length, estimated: false });
  const positionLabel = (position: MfPortfolioPosition) =>
    `${position.companyName} (${position.entityName?.trim() || "Unassigned"})`;
  if (!positions.length) return unavailable("No investments in the selected scope.");
  if (new Set(positions.map(p => p.currency.toUpperCase())).size !== 1 || positions.some(p => !p.currency))
    return unavailable("A combined XIRR requires one reporting currency.");
  const openDates = new Set(positions.filter(p => !p.closed).map(p => p.valuationDate));
  // Use available dated valuations. Freshness affects disclosure, never
  // eligibility: an old statement is not a missing valuation.
  const today = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  let staleOrUnknownAge = false;
  for (const date of openDates) {
    const parsed = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
    if (!date || !Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== date)
      return unavailable("A valid valuation date is required for every open holding.");
    if (date > today) return unavailable("A holding has a future valuation date.");
    const ageDays = navWorkingDayAge(date, today);
    if (ageDays == null || ageDays > 1) staleOrUnknownAge = true;
  }
  const estimated = openDates.size > 1 || staleOrUnknownAge;
  const valuationDates = [...openDates].filter((date): date is string => !!date).sort();
  const valuationRange = valuationDates.length > 1
    ? `${valuationDates[0]} to ${valuationDates.at(-1)}`
    : valuationDates[0];
  const dates = new Map<string, number>();
  const used = new Set<string>();
  for (const position of positions) {
    if (!position.flows?.length)
      return unavailable(`${positionLabel(position)}: ${position.reason || "Saved cash flows or valuation are unavailable."}`);
    for (const id of position.ledgerIds) {
      if (used.has(id)) return unavailable("A transaction matches more than one holding. Resolve its investment identity before calculating portfolio XIRR.");
      used.add(id);
    }
    for (const flow of position.flows) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(flow.date) || !Number.isFinite(Date.parse(flow.date)) || !Number.isFinite(flow.amount))
        return unavailable(`${positionLabel(position)}: invalid cash-flow date or amount.`);
      dates.set(flow.date, (dates.get(flow.date) || 0) + flow.amount);
    }
  }
  // Same-day switches and reinvestments cancel here, rather than being averaged
  // as separate investment returns. Terminal values appear exactly once.
  const value = calculateXIRR([...dates].map(([date, amount]) => ({ date: new Date(`${date}T00:00:00Z`), amount })));
  if (value == null || !Number.isFinite(value)) return unavailable("The combined dated cash flows do not produce a calculable XIRR.");
  return { status: "calculated" as const, value: value * 100, reason: null,
    estimated,
    description: estimated
      ? `Estimated XIRR using available NAV and statement valuations dated ${valuationRange}. Actual dates are retained; older or mixed-date values may not reflect the current portfolio return.`
      : "One XIRR from combined saved dated cash flows and closing valuations; includes exited investments. Saved purchase details are used where no transactions exist.",
    positionCount: positions.length };
}
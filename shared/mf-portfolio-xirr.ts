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
  if (!positions.length) return unavailable("No investments in the selected scope.");
  if (new Set(positions.map(p => p.currency.toUpperCase())).size !== 1 || positions.some(p => !p.currency))
    return unavailable("A combined XIRR requires one reporting currency.");
  const openDates = new Set(positions.filter(p => !p.closed).map(p => p.valuationDate));
  // User-approved tolerance: at most one Indian working day old.
  // Weekends and published holidays do not age a NAV; never redate flows.
  const today = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  for (const date of openDates) {
    const parsed = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
    if (!date || !Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== date)
      return unavailable("A valid NAV valuation date is required for every open holding.");
    if (date > today) return unavailable("A holding has a future NAV valuation date.");
    const ageDays = navWorkingDayAge(date, today);
    if (ageDays == null) return unavailable("The Indian holiday calendar needs updating before NAV working-day freshness can be verified.");
    if (ageDays > 1)
      return unavailable(`Portfolio XIRR requires NAVs no more than one working day old, excluding weekends and Indian market holidays. At least one holding is outside this limit. ${positions.filter(p => !p.closed && p.valuationDate === date).map(p => p.companyName).join(", ")}: valuation dated ${date}.`);
  }
  const estimated = openDates.size > 1;
  const dates = new Map<string, number>();
  const used = new Set<string>();
  for (const position of positions) {
    if (!position.flows?.length)
      return unavailable(`${position.companyName}: ${position.reason || "Saved cash flows or valuation are unavailable."}`);
    for (const id of position.ledgerIds) {
      if (used.has(id)) return unavailable("A transaction matches more than one holding. Resolve its investment identity before calculating portfolio XIRR.");
      used.add(id);
    }
    for (const flow of position.flows) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(flow.date) || !Number.isFinite(Date.parse(flow.date)) || !Number.isFinite(flow.amount))
        return unavailable(`${position.companyName}: invalid cash-flow date or amount.`);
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
      ? "Estimated XIRR using NAVs within one working day, excluding weekends and Indian market holidays; actual NAV dates are retained."
      : "One XIRR from combined saved dated cash flows and closing valuations; includes exited investments. Saved purchase details are used where no transactions exist.",
    positionCount: positions.length };
}
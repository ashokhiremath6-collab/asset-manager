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

function validDate(date: string | null): date is string {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === date;
}

function positionIssue(position: MfPortfolioPosition, today: string): string | null {
  if (!position.flows?.length)
    return position.reason || "Saved cash flows or valuation are unavailable.";
  if (!position.currency?.trim()) return "A reporting currency is required.";
  if (!position.closed) {
    if (!validDate(position.valuationDate)) return "A valid valuation date is required for every open holding.";
    if (position.valuationDate > today) return "A holding has a future valuation date.";
  }
  for (const flow of position.flows) {
    if (!validDate(flow.date) || !Number.isFinite(flow.amount))
      return "Invalid cash-flow date or amount.";
    if (flow.date > today) return "A cash flow has a future date.";
    if (position.valuationDate && flow.date > position.valuationDate)
      return "A cash flow falls after the closing valuation.";
  }
  return null;
}

// Read-time coverage only: source positions and ledger evidence are never changed.
// Reject all claimants of an ambiguous transaction, not whichever is encountered last.
export function calculateMfPortfolioXirr(positions: MfPortfolioPosition[], now = new Date()) {
  const today = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const claimants = new Map<string, number>();
  for (const position of positions) for (const id of new Set(position.ledgerIds)) {
    claimants.set(id, (claimants.get(id) || 0) + 1);
  }
  const issues = positions.map(position => position.ledgerIds.some(id => (claimants.get(id) || 0) > 1)
    ? "A transaction matches more than one position. Its investment identity must be resolved."
    : positionIssue(position, today));
  const eligible = positions.filter((_, index) => !issues[index]);
  const excludedPositions = positions.flatMap((position, index) => issues[index]
    ? [{ id: position.id, companyName: position.companyName, entityName: position.entityName, reason: issues[index]! }]
    : []);
  const positionResults = positions.map((position, index) => {
    const result = issues[index] ? null : calculateCompleteMfPortfolioXirr([position], now);
    return { id: position.id, companyName: position.companyName, entityName: position.entityName,
      closed: !!position.closed, included: !issues[index],
      status: result?.status || "unavailable" as const,
      value: result?.value ?? null, reason: issues[index] || result?.reason || null };
  });
  const result = calculateCompleteMfPortfolioXirr(eligible, now);
  const partial = excludedPositions.length > 0;
  const coverage = `Eligible positions only: ${eligible.length} of ${positions.length} included; ${excludedPositions.length} excluded.`;
  return {
    ...result,
    reason: !eligible.length && positions.length
      ? "No eligible positions have usable linked cash flows and valuations." : result.reason,
    description: partial ? `${coverage} ${result.description}` : result.description,
    partial, excludedCount: excludedPositions.length, totalPositionCount: positions.length,
    excludedPositions, positionResults,
  };
}

function calculateCompleteMfPortfolioXirr(positions: MfPortfolioPosition[], now = new Date()) {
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
      if (!validDate(flow.date) || !Number.isFinite(flow.amount))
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
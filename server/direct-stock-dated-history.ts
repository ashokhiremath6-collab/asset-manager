import type { CompleteHistorySecurity } from "./direct-equity-complete-history";
import { aggregatePeriodRows, type PeriodInvestmentRow } from "@shared/period-report";
import { calculateXIRR } from "@shared/xirr";
import type { HistoricalHoldingValue } from "./historical-gains-valuation";
import { isValidIso } from "./gains-statement";

export type DatedStockRow = PeriodInvestmentRow & {
  currentHoldingId: string | null;
  openingQuantity: number | null; closingQuantity: number | null;
  purchases: number; sales: number; income: number; fees: number;
  marketMovement: number | null; netWorthMovement: number | null;
  quantityStatus: "verified" | "unavailable";
  events: NonNullable<CompleteHistorySecurity["workingHistory"]>["events"];
};
const units = (e: { action: string; quantity: number }) =>
  ["BUY", "SUBSCRIPTION", "MERGER_IN"].includes(e.action) ? e.quantity :
    ["SELL", "REDEMPTION", "MERGER_OUT"].includes(e.action) ? -e.quantity :
      e.action === "SPLIT" ? e.quantity : 0;
const tolerance = (q: number) => Math.max(1e-6, Math.abs(q) * 1e-5);

/**
 * End-of-day trade-date positions. Both boundaries are actual requested dates;
 * movements are (from, to]. No current value or undated price is backfilled.
 * The immutable ledger/correction chain is selected before reaching this function.
 */
export async function buildDatedStockHistory(input: {
  from: string; to: string; today: string; securities: CompleteHistorySecurity[];
  value: (security: CompleteHistorySecurity, quantity: number, date: string) => Promise<HistoricalHoldingValue | null>;
}) {
  const investments: DatedStockRow[] = [];
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(6, input.securities.length) }, async () => {
    while (cursor < input.securities.length) {
      const security = input.securities[cursor++];
      const history = security.workingHistory;
      const events = (history?.events || []).filter(e => e.date <= input.today);
      const reasons = [...(history?.issues || [])];
      if (!history || !events.length || security.historyBasis === "SAVED_PURCHASE") {
        reasons.push("Verified transaction history is unavailable; a current purchase summary cannot prove a past position.");
      }
      let balance = 0;
      // Same-day fills have no reliable chronological ordering: validate daily closes.
      const byDate = new Map<string, number>();
      for (const event of events) {
        if (!Number.isFinite(event.quantity) || !Number.isFinite(event.amount)) reasons.push("Invalid recorded transaction quantity or amount.");
        byDate.set(event.date, (byDate.get(event.date) || 0) + units(event));
      }
      for (const [, delta] of [...byDate].sort(([a], [b]) => a.localeCompare(b))) {
        balance += delta;
        if (balance < -tolerance(balance)) reasons.push("Recorded sales exceed acquired shares; opening evidence or a correction is missing.");
      }
      if (Math.abs(balance - security.quantityReconciliation.currentQuantity) > tolerance(security.quantityReconciliation.currentQuantity)) {
        reasons.push("Transaction quantities do not reconcile to today's position. Historical quantities are not verified.");
      }
      const quantityValid = reasons.length === 0;
      const at = (date: string) => events.filter(e => e.date <= date).reduce((q, e) => q + units(e), 0);
      const openingQuantity = quantityValid ? Math.max(0, at(input.from)) : null;
      const closingQuantity = quantityValid ? Math.max(0, at(input.to)) : null;
      if (input.securities.some(other => other !== security && other.entityId === security.entityId &&
        other.securityKey === security.securityKey && other.workingHistory?.portfolioId === history?.portfolioId &&
        other.currency !== security.currency)) {
        reasons.push("The same recorded position has cash flows in another currency; dated currency normalization is required before measuring its return.");
      }
      const period = events.filter(e => e.date > input.from && e.date <= input.to);
      const sum = (actions: string[]) => period.filter(e => actions.includes(e.action)).reduce((n, e) => n + e.amount, 0);
      const purchases = sum(["BUY", "SUBSCRIPTION"]), sales = sum(["SELL", "REDEMPTION"]);
      const income = sum(["DIVIDEND", "INTEREST"]), fees = sum(["FEE"]);
      // Provider close series can be split-adjusted. Do not multiply historical
      // pre-action units by an adjusted price and call that an actual valuation.
      const corporateActionGap = events.some(e => e.action === "SPLIT" || e.action.startsWith("MERGER_"));
      if (corporateActionGap) reasons.push("Corporate-action quantities are recorded; dated valuation requires verified unadjusted prices and transfer treatment.");
      async function boundary(quantity: number | null, date: string) {
        if (quantity === null || corporateActionGap) return null;
        if (quantity === 0) return { marketValue: 0, priceDate: date };
        try {
          const v = await input.value(security, quantity, date);
          if (!v || !Number.isFinite(v.marketValue) || v.marketValue <= 0 || !isValidIso(v.priceDate) || v.priceDate > date) return null;
          return v;
        } catch { return null; }
      }
      const start = await boundary(openingQuantity, input.from);
      const end = input.from === input.to ? start : await boundary(closingQuantity, input.to);
      if (quantityValid && !start && !corporateActionGap) reasons.push(`No usable price could be retrieved on or before ${input.from}, including the extended history lookup.`);
      if (quantityValid && !end && !corporateActionGap) reasons.push(`No usable price could be retrieved on or before ${input.to}, including the extended history lookup.`);
      const valuationEstimated = !!((start && Date.parse(input.from) - Date.parse(start.priceDate) > 7 * 86400000) ||
        (end && Date.parse(input.to) - Date.parse(end.priceDate) > 7 * 86400000));
      const invested = purchases + fees, withdrawn = sales + income;
      const status = reasons.length ? "unavailable" as const : "ok" as const;
      const flows = period.filter(e => ["BUY", "SUBSCRIPTION", "SELL", "REDEMPTION", "DIVIDEND", "INTEREST", "FEE"].includes(e.action))
        .map(e => ({ date: e.date, amount: e.amount * (["BUY", "SUBSCRIPTION", "FEE"].includes(e.action) ? -1 : 1) }));
      const gain = status === "ok" ? end!.marketValue - start!.marketValue - invested + withdrawn : null;
      const xirr = status === "ok" && input.from !== input.to ? calculateXIRR([
        { date: new Date(`${input.from}T00:00:00Z`), amount: -start!.marketValue },
        ...flows.map(f => ({ ...f, date: new Date(`${f.date}T00:00:00Z`) })),
        { date: new Date(`${input.to}T00:00:00Z`), amount: end!.marketValue },
      ]) : null;
      investments.push({
        currentHoldingId: security.securityKey.startsWith("holding:") ? security.securityKey.slice(8) : null,
        key: `${security.entityId || "unassigned"}|${security.currency}|${security.securityKey}`,
        name: security.name, assetClass: "DIRECT_EQUITY", currency: security.currency,
        entityId: security.entityId, entityName: security.entityName,
        accountId: history?.portfolioId || null, accountName: null, status, reasons: [...new Set(reasons)], valuationEstimated,
        openingQuantity, closingQuantity, quantityStatus: quantityValid ? "verified" : "unavailable",
        startValue: start?.marketValue ?? null, endValue: end?.marketValue ?? null,
        startValuationDate: start?.priceDate ?? null, endValuationDate: end?.priceDate ?? null,
        invested, withdrawn, purchases, sales, income, fees, gain, irrPct: xirr == null ? null : xirr * 100, flows,
        marketMovement: status === "ok" ? end!.marketValue - start!.marketValue - purchases + sales : null,
        netWorthMovement: status === "ok" ? end!.marketValue - start!.marketValue : null,
        events: period,
      });
    }
  }));
  investments.sort((a, b) => (a.entityName || "").localeCompare(b.entityName || "") || a.name.localeCompare(b.name));
  const totals = [...new Set(investments.map(r => r.currency))].map(currency =>
    aggregatePeriodRows(investments.filter(r => r.currency === currency), "DIRECT_EQUITY", currency, input.from, input.to));
  return { from: input.from, to: input.to, dateBasis: "end-of-day-trade-date" as const, investments, totals,
    complete: investments.length > 0 && investments.every(r => r.status === "ok"),
    warnings: [
      ...(investments.some(r => r.valuationEstimated) ? ["Some stock valuations use earlier available closing prices more than seven days old. These valuations, movements and returns are estimates; actual price dates are shown for each position."] : []),
      "The latest available closing price on or before each selected date is used automatically; extended gaps are carried forward as estimates, never filled with a future price.",
      "Coverage is for retained recorded positions and transactions. Older unrecorded exits cannot be inferred.",
      "Purchases and sales are transfers between investments and cash, not automatically net-worth gains. No bank entries are created.",
      "Market / other movement is the valuation residual; separately recorded income and fees are disclosed rather than hidden in it."],
  };
}
import { aggregatePeriodRows, type PeriodInvestmentRow } from "@shared/period-report";
import { calculateXIRR } from "@shared/xirr";
import { selectLatestActiveManualValuation, strictManualLedgerIsoDate } from "./manual-asset-ledger";

export type FixedIncomeHistoryRow = PeriodInvestmentRow & {
  contributions: number; principalRepaid: number; netIncome: number; grossIncome: number | null;
  withholdingTax: number | null; taxPayments: number; currentValue: number | null;
};
type Input = {
  from: string; to: string; today: string;
  holdings: any[]; cashFlows: any[]; valuations: any[]; transactions?: any[];
  ownerNames: Map<string, string>;
  bridgeAsOf?: boolean;
};
const outgoing = new Set(["INVESTMENT", "CONTRIBUTION", "TAX_PAYMENT"]);
const principal = new Set(["PRINCIPAL_REPAYMENT", "WITHDRAWAL", "CAPITAL_DISTRIBUTION"]);
const income = new Set(["INTEREST", "DIVIDEND", "DISTRIBUTION"]);
const activeRows = (rows: any[]) => {
  const superseded = new Set(rows.map(r => r.supersedesId).filter(Boolean));
  return rows.filter(r => r.entryKind !== "REVERSAL" && !superseded.has(r.id));
};
const money = (n: unknown) => n != null && n !== "" && Number.isFinite(Number(n));

/** Exact recorded marks, never interpolated bond prices, accrued interest or inferred maturity proceeds. */
export function buildFixedIncomeHistory(input: Input) {
  const holdings = [...input.holdings];
  const ids = new Set(holdings.map(h => h.id));
  for (const evidence of [...input.cashFlows, ...input.valuations]) if (!ids.has(evidence.assetId)) {
    ids.add(evidence.assetId);
    holdings.push({ id: evidence.assetId, instrumentName: evidence.assetName || "Removed fixed-income entry",
      entityId: evidence.entityId || null, currentValue: null, orphan: true });
  }
  for (const t of input.transactions || []) {
    if (holdings.some(h => h.id === t.appliedHoldingId || (!t.appliedHoldingId &&
      (h.entityId || null) === (t.entityId || null) &&
      ((t.isin && t.isin === h.isin) || String(t.name || "").trim().toUpperCase() === String(h.instrumentName).trim().toUpperCase())))) continue;
    const id = t.appliedHoldingId || `unlinked-fixed-income:${t.id}`;
    holdings.push({ id, instrumentName: t.name || "Fixed-income trade requiring review", isin: t.isin,
      entityId: t.entityId || null, currentValue: null, orphan: true,
      historyBlocker: "Trade history has no verified current position or reconciled valuation and cash-flow evidence." });
  }
  const investments: FixedIncomeHistoryRow[] = holdings.map(h => {
    const reasons: string[] = h.historyBlocker ? [h.historyBlocker] : [];
    const cashFlows = activeRows(input.cashFlows.filter(f => f.assetId === h.id));
    const selected = selectLatestActiveManualValuation(input.valuations.filter(v => v.assetId === h.id));
    const marks = selected.active;
    if (selected.malformed) reasons.push("A recorded valuation has an invalid date or amount.");
    if ([...cashFlows, ...marks].some(e => (e.entityId || null) !== (h.entityId || null) || e.currency !== "INR"))
      reasons.push("Recorded evidence has a different owner or currency. Reconcile it before using this INR register position.");
    if (marks.some(v => !money(v.amount) || Number(v.externalInflows || 0) !== 0 || Number(v.externalOutflows || 0) !== 0))
      reasons.push("A valuation has missing value or embedded capital movements that need reconciliation with the cash-flow ledger.");
    if (cashFlows.some(f => !strictManualLedgerIsoDate(f.date) || f.date > input.today || !money(f.amount) ||
      Number(f.amount) < 0 || (!outgoing.has(f.type) && !principal.has(f.type) && !income.has(f.type))))
      reasons.push("A recorded cash flow has an invalid date, amount or event type.");
    if ((input.transactions || []).some(t => t.appliedHoldingId === h.id ||
      (!t.appliedHoldingId && (!t.entityId || (t.entityId || null) === (h.entityId || null)) &&
        ((t.isin && t.isin === h.isin) || String(t.name || "").trim().toUpperCase() === String(h.instrumentName).trim().toUpperCase()))))
      reasons.push("Related trade-ledger history needs reconciliation with the fixed-income cash-flow ledger; it has not been silently omitted or counted twice.");
    for (const f of cashFlows) if (f.grossAmount != null || f.withholdingTax != null) {
      const gross = Number(f.grossAmount), tax = Number(f.withholdingTax), net = Number(f.amount);
      if (!income.has(f.type) || !money(f.grossAmount) || !money(f.withholdingTax) ||
        gross < 0 || tax < 0 || tax > gross || Math.abs(gross - tax - net) > Math.max(0.01, Math.abs(gross) * 1e-7))
        reasons.push("Income, withholding tax and net cash do not reconcile.");
    }
    function boundary(date: string) {
      if (input.bridgeAsOf && date === input.today && !marks.some(v => v.valuationDate === date) &&
        !h.orphan && money(h.currentValue) && Number(h.currentValue) >= 0) {
        return { value: Number(h.currentValue), valuationDate: date, estimated: false, source: "current" };
      }
      const eligible = marks.filter(v => v.valuationDate <= date);
      const markDate = input.bridgeAsOf && eligible.length
        ? eligible.reduce((latest, mark) => mark.valuationDate > latest ? mark.valuationDate : latest, eligible[0].valuationDate)
        : date;
      const sameDay = marks.filter(v => v.valuationDate === markDate);
      if (!sameDay.length) {
        if (input.bridgeAsOf && date === input.today && !h.orphan && money(h.currentValue) && Number(h.currentValue) >= 0) {
          return { value: Number(h.currentValue), valuationDate: date, estimated: false, source: "current" };
        }
        reasons.push(`Recorded valuation unavailable for ${date}. Add a dated valuation using Fixed-income cash-flow entry; purchase cost, face value and coupon rates are not historical prices.`);
        return null;
      }
      if (new Set(sameDay.map(v => Number(v.amount))).size > 1) {
        reasons.push(`Conflicting valuations exist for ${date}. Correct or reverse the superseded evidence.`);
        return null;
      }
      const value = Number(sameDay[0].amount);
      if (!money(sameDay[0].amount) || value < 0) return null;
      if (date === input.today && (h.orphan || !money(h.currentValue) || Math.abs(value - Number(h.currentValue)) > 0.01)) {
        reasons.push("The dated valuation does not reconcile to the current register. A removed entry is not evidence of a sale or zero balance.");
        return null;
      }
      const estimated = markDate !== date;
      if (input.bridgeAsOf && estimated && cashFlows.some(flow => flow.date > markDate && flow.date <= date)) {
        reasons.push(`A cash flow occurred after the ${markDate} valuation and before ${date}; the carried valuation cannot be reconciled.`);
        return null;
      }
      return { value, valuationDate: markDate, estimated, source: "dated" };
    }
    const startBoundary = boundary(input.from), endBoundary = input.to === input.from ? startBoundary : boundary(input.to);
    const startValue = startBoundary?.value ?? null, endValue = endBoundary?.value ?? null;
    const valuationEstimated = !!(startBoundary?.estimated || endBoundary?.estimated);
    const period = cashFlows.filter(f => f.date > input.from && f.date <= input.to);
    const sum = (predicate: (f: any) => boolean) => period.filter(predicate).reduce((n, f) => n + Number(f.amount), 0);
    const contributions = sum(f => ["INVESTMENT", "CONTRIBUTION"].includes(f.type));
    const taxPayments = sum(f => f.type === "TAX_PAYMENT");
    const principalRepaid = sum(f => principal.has(f.type)), netIncome = sum(f => income.has(f.type));
    const payouts = period.filter(f => income.has(f.type));
    const taxKnown = payouts.every(f => f.grossAmount != null && f.withholdingTax != null);
    const grossIncome = taxKnown ? payouts.reduce((n, f) => n + Number(f.grossAmount), 0) : null;
    const withholdingTax = taxKnown ? payouts.reduce((n, f) => n + Number(f.withholdingTax), 0) : null;
    const invested = contributions + taxPayments, withdrawn = principalRepaid + netIncome;
    const flows = period.map(f => ({ date: f.date, amount: Number(f.amount) * (outgoing.has(f.type) ? -1 : 1) }));
    const status = reasons.length ? "unavailable" as const : "ok" as const;
    const rate = status === "ok" && !valuationEstimated && input.from !== input.to ? calculateXIRR([
      { date: new Date(input.from), amount: -startValue! },
      ...flows.map(f => ({ date: new Date(f.date), amount: f.amount })),
      { date: new Date(input.to), amount: endValue! },
    ]) : null;
    return { key: h.id, name: h.instrumentName, assetClass: "FIXED_INCOME", currency: "INR",
      entityId: h.entityId || null, entityName: input.ownerNames.get(h.entityId) || null,
      accountId: null, accountName: null, status, reasons: [...new Set(reasons)], startValue, endValue,
      startValuationDate: startBoundary?.valuationDate ?? null, endValuationDate: endBoundary?.valuationDate ?? null,
      valuationEstimated,
      startValuationSource: startBoundary?.source ?? null, endValuationSource: endBoundary?.source ?? null,
      invested, withdrawn, gain: status === "ok" && !valuationEstimated ? endValue! - startValue! - invested + withdrawn : null,
      irrPct: rate == null ? null : rate * 100, flows, contributions, principalRepaid, netIncome, grossIncome,
      withholdingTax, taxPayments, currentValue: h.currentValue ?? null };
  });
  return { from: input.from, to: input.to, investments,
    totals: investments.length ? [aggregatePeriodRows(investments, "FIXED_INCOME", "INR", input.from, input.to)] : [],
     basis: `Exact dated valuations and recorded cash flows only. Coupon schedule completeness is not verified. No accrued interest, maturity proceeds, purchases or bank entries have been inferred.${input.bridgeAsOf ? " Bridge mode carries the latest prior mark only when no recorded movement intervenes; actual mark dates are shown and estimated-boundary returns are suppressed." : ""}` };
}
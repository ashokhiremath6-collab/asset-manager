import { aggregatePeriodRows, type PeriodInvestmentRow } from "@shared/period-report";
import { calculateXIRR } from "@shared/xirr";
import { selectLatestActiveManualValuation, strictManualLedgerIsoDate } from "./manual-asset-ledger";

export type PrivateInvestmentHistoryRow = PeriodInvestmentRow & {
  contributions: number;
  capitalReturned: number;
  netIncome: number;
  grossIncome: number | null;
  withholdingTax: number | null;
  taxPayments: number;
  currentValue: number | null;
};
type Input = { from: string; to: string; today: string; investments: any[]; cashFlows: any[];
  valuations: any[]; ownerNames: Map<string, string>; bridgeAsOf?: boolean };
const outgoing = new Set(["INVESTMENT", "CONTRIBUTION", "TAX_PAYMENT"]);
const returned = new Set(["WITHDRAWAL", "CAPITAL_DISTRIBUTION", "PRINCIPAL_REPAYMENT"]);
const income = new Set(["DISTRIBUTION", "DIVIDEND", "INTEREST"]);
const money = (v: unknown) => v != null && v !== "" && Number.isFinite(Number(v));
function active(rows: any[]) {
  const superseded = new Set(rows.map(row => row.supersedesId).filter(Boolean));
  return rows.filter(row => row.entryKind !== "REVERSAL" && !superseded.has(row.id));
}

/** Exact company marks and explicit movements; cumulative register metrics are never historical evidence. */
export function buildPrivateInvestmentHistory(input: Input) {
  const records = input.investments.map(row => ({ ...row, orphan: false }));
  const ids = new Set(records.map(row => row.id));
  for (const evidence of [...input.cashFlows, ...input.valuations]) {
    if (ids.has(evidence.assetId)) continue;
    ids.add(evidence.assetId);
    records.push({ id: evidence.assetId, companyName: evidence.assetName || "Removed private investment",
      entityId: evidence.entityId || null, currency: evidence.currency, currentValuation: null,
      status: null, orphan: true });
  }
  const rows: PrivateInvestmentHistoryRow[] = records.map(record => {
    const reasons: string[] = [];
    const currency = /^[A-Z]{3}$/.test(String(record.currency || "").toUpperCase())
      ? String(record.currency).toUpperCase() : "";
    const cashFlows = active(input.cashFlows.filter(row => row.assetId === record.id));
    const selected = selectLatestActiveManualValuation(input.valuations.filter(row => row.assetId === record.id));
    const marks = selected.active;
    if (!currency) reasons.push("The investment currency is missing or invalid.");
    if (selected.malformed) reasons.push("A recorded valuation has an invalid date or amount.");
    if ([...cashFlows, ...marks].some(row =>
      (row.entityId || null) !== (record.entityId || null) || row.currency !== currency)) {
      reasons.push("Recorded evidence has a different owner or currency. Reconcile it before reporting this investment.");
    }
    if (marks.some(mark => !money(mark.amount) || Number(mark.externalInflows || 0) !== 0 ||
      Number(mark.externalOutflows || 0) !== 0)) {
      reasons.push("A valuation has missing value or embedded capital movements that must be reconciled with the cash-flow ledger.");
    }
    if (cashFlows.some(flow => !strictManualLedgerIsoDate(flow.date) || flow.date > input.today ||
      !money(flow.amount) || Number(flow.amount) < 0 ||
      (!outgoing.has(flow.type) && !returned.has(flow.type) && !income.has(flow.type)))) {
      reasons.push("A recorded cash flow has an invalid date, amount or event type.");
    }
    for (const flow of cashFlows) {
      if (flow.grossAmount == null && flow.withholdingTax == null) continue;
      const gross = Number(flow.grossAmount), tax = Number(flow.withholdingTax), net = Number(flow.amount);
      if (!income.has(flow.type) || !money(flow.grossAmount) || !money(flow.withholdingTax) ||
        gross < 0 || tax < 0 || tax > gross ||
        Math.abs(gross - tax - net) > Math.max(0.01, Math.abs(gross) * 1e-7)) {
        reasons.push("Income, withholding tax and net cash do not reconcile.");
      }
    }
    function boundary(date: string) {
      const currentPosition = record.status === "Active" || record.status === "Partially Exited";
      if (input.bridgeAsOf && date === input.today && !marks.some(mark => mark.valuationDate === date) &&
        !record.orphan && currentPosition && money(record.currentValuation) && Number(record.currentValuation) >= 0) {
        return { value: Number(record.currentValuation), valuationDate: date, estimated: false, source: "current" };
      }
      const eligible = marks.filter(mark => mark.valuationDate <= date);
      const markDate = input.bridgeAsOf && eligible.length
        ? eligible.reduce((latest, mark) => mark.valuationDate > latest ? mark.valuationDate : latest, eligible[0].valuationDate)
        : date;
      const same = marks.filter(mark => mark.valuationDate === markDate);
      if (!same.length) {
        const current = record.status === "Active" || record.status === "Partially Exited";
        if (input.bridgeAsOf && date === input.today && !record.orphan && current &&
          money(record.currentValuation) && Number(record.currentValuation) >= 0) {
          return { value: Number(record.currentValuation), valuationDate: date, estimated: false, source: "current" };
        }
        reasons.push(`Recorded private-investment valuation unavailable for ${date}. Add the exact dated value using Private investment cash-flow entry; investment amount, units, prices, stake, status, exit amount, MOIC and reported XIRR are not dated valuations.`);
        return null;
      }
      if (new Set(same.map(mark => Number(mark.amount))).size > 1) {
        reasons.push(`Conflicting valuations exist for ${date}. Correct or reverse the superseded evidence.`);
        return null;
      }
      const value = Number(same[0].amount);
      if (!money(same[0].amount) || value < 0) return null;
      const current = record.status === "Active" || record.status === "Partially Exited";
      if (date === input.today && (record.orphan || !current || !money(record.currentValuation) ||
        Math.abs(value - Number(record.currentValuation)) > 0.01)) {
        reasons.push("The dated valuation does not reconcile to the current active investment value. Exit, write-off or removal is not evidence of proceeds or a zero balance.");
        return null;
      }
      const estimated = markDate !== date;
      if (input.bridgeAsOf && estimated && cashFlows.some(flow => flow.date > markDate && flow.date <= date)) {
        reasons.push(`A cash flow occurred after the ${markDate} valuation and before ${date}; the carried valuation cannot be reconciled.`);
        return null;
      }
      return { value, valuationDate: markDate, estimated, source: "dated" };
    }
    const startBoundary = boundary(input.from);
    const endBoundary = input.to === input.from ? startBoundary : boundary(input.to);
    const startValue = startBoundary?.value ?? null;
    const endValue = endBoundary?.value ?? null;
    const valuationEstimated = !!(startBoundary?.estimated || endBoundary?.estimated);
    const period = cashFlows.filter(flow => flow.date > input.from && flow.date <= input.to);
    const sum = (set: Set<string>) => period.filter(flow => set.has(flow.type))
      .reduce((total, flow) => total + Number(flow.amount), 0);
    const contributions = period.filter(flow => flow.type === "INVESTMENT" || flow.type === "CONTRIBUTION")
      .reduce((total, flow) => total + Number(flow.amount), 0);
    const taxPayments = period.filter(flow => flow.type === "TAX_PAYMENT")
      .reduce((total, flow) => total + Number(flow.amount), 0);
    const capitalReturned = sum(returned), netIncome = sum(income);
    const payouts = period.filter(flow => income.has(flow.type));
    const taxKnown = payouts.every(flow => flow.grossAmount != null && flow.withholdingTax != null);
    const grossIncome = taxKnown ? payouts.reduce((t, f) => t + Number(f.grossAmount), 0) : null;
    const withholdingTax = taxKnown ? payouts.reduce((t, f) => t + Number(f.withholdingTax), 0) : null;
    const invested = contributions + taxPayments, withdrawn = capitalReturned + netIncome;
    const flows = period.map(flow => ({ date: flow.date,
      amount: Number(flow.amount) * (outgoing.has(flow.type) ? -1 : 1) }));
    const status = reasons.length ? "unavailable" as const : "ok" as const;
    const rate = status === "ok" && !valuationEstimated && input.from !== input.to ? calculateXIRR([
      { date: new Date(input.from), amount: -startValue! },
      ...flows.map(flow => ({ date: new Date(flow.date), amount: flow.amount })),
      { date: new Date(input.to), amount: endValue! },
    ]) : null;
    return {
      key: record.id, name: record.companyName, assetClass: "PRIVATE_INVESTMENT",
      currency: currency || "INR", entityId: record.entityId || null,
      entityName: input.ownerNames.get(record.entityId) || null, accountId: null, accountName: null,
      status, reasons: [...new Set(reasons)], startValue, endValue,
      startValuationDate: startBoundary?.valuationDate ?? null,
      endValuationDate: endBoundary?.valuationDate ?? null, valuationEstimated,
      startValuationSource: startBoundary?.source ?? null,
      endValuationSource: endBoundary?.source ?? null, invested, withdrawn,
      gain: status === "ok" && !valuationEstimated ? endValue! - startValue! - invested + withdrawn : null,
      irrPct: rate == null ? null : rate * 100, flows, contributions, capitalReturned, netIncome,
      grossIncome, withholdingTax, taxPayments, currentValue: record.currentValuation ?? null,
    };
  });
  return { from: input.from, to: input.to, investments: rows,
    totals: [...new Set(rows.map(row => row.currency))].map(currency =>
      aggregatePeriodRows(rows.filter(row => row.currency === currency),
        "PRIVATE_INVESTMENT", currency, input.from, input.to)),
     basis: `Exact dated private-investment valuations and recorded cash flows only. Investment amount/date, units, prices, stake, status, exit fields, MOIC and reported XIRR are not substituted for period evidence. Contribution, distribution and exit completeness is not verified.${input.bridgeAsOf ? " Bridge mode carries the latest prior mark only when no recorded movement intervenes; actual mark dates are shown and estimated-boundary returns are suppressed." : ""}` };
}
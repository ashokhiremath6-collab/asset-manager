import { aggregatePeriodRows, type PeriodInvestmentRow } from "@shared/period-report";
import { calculateXIRR } from "@shared/xirr";
import { selectLatestActiveManualValuation, strictManualLedgerIsoDate, registerEstimateFrom } from "./manual-asset-ledger";

export type PromoterHistoryRow = PeriodInvestmentRow & {
  contributions: number; salesAndCapitalReturned: number; netIncome: number;
  grossIncome: number | null; withholdingTax: number | null; taxPayments: number;
  currentValue: number | null;
  currentValuationDate?: string | null;
  statementAccount?: boolean;
};
type Input = { from: string; to: string; today: string; holdings: any[]; cashFlows: any[]; valuations: any[];
  bridgeAsOf?: boolean };
export type EquityLineHistoryClass = "PROMOTER" | "IIFL";
const outgoing = new Set(["INVESTMENT", "CONTRIBUTION", "TAX_PAYMENT"]);
const returned = new Set(["WITHDRAWAL", "CAPITAL_DISTRIBUTION", "PRINCIPAL_REPAYMENT"]);
const income = new Set(["DISTRIBUTION", "DIVIDEND", "INTEREST"]);
const money = (value: unknown) => value != null && value !== "" && Number.isFinite(Number(value));
function active(rows: any[]) {
  const superseded = new Set(rows.map(row => row.supersedesId).filter(Boolean));
  return rows.filter(row => row.entryKind !== "REVERSAL" && !superseded.has(row.id));
}

/** Exact recorded position values and explicit owner-scoped movements only. */
export function buildEquityLineHistory(input: Input, assetClass: EquityLineHistoryClass) {
  const label = assetClass === "IIFL" ? "IIFL" : "promoter-holding";
  const records = input.holdings.map(row => ({ ...row, orphan: false }));
  const ids = new Set(records.map(row => row.id));
  for (const evidence of [...input.cashFlows, ...input.valuations]) {
    if (ids.has(evidence.assetId)) continue;
    ids.add(evidence.assetId);
    records.push({ id: evidence.assetId, name: evidence.assetName || `Removed ${label} holding`,
      entityId: evidence.entityId || null, entityName: null, currentValue: null, orphan: true });
  }
  const investments: PromoterHistoryRow[] = records.map(record => {
    const reasons: string[] = [], currency = "INR";
    if (record.ownerAmbiguous && (assetClass === "IIFL" || input.bridgeAsOf))
      reasons.push("The holding owner is ambiguous; resolve its entity before using dated evidence.");
    const cashFlows = active(input.cashFlows.filter(row => row.assetId === record.id));
    const selected = selectLatestActiveManualValuation(input.valuations.filter(row => row.assetId === record.id));
    const marks = selected.active;
    if (selected.malformed) reasons.push("A recorded valuation has an invalid date or amount.");
    if ([...cashFlows, ...marks].some(row =>
      (row.entityId || null) !== (record.entityId || null) || row.currency !== currency))
      reasons.push("Recorded evidence has a different owner or currency.");
    if (marks.some(mark => !money(mark.amount) || Number(mark.externalInflows || 0) !== 0 ||
      Number(mark.externalOutflows || 0) !== 0))
      reasons.push("A valuation has a missing value or embedded movement; record movements separately.");
    if (cashFlows.some(flow => !strictManualLedgerIsoDate(flow.date) || flow.date > input.today ||
      !money(flow.amount) || Number(flow.amount) < 0 ||
      (!outgoing.has(flow.type) && !returned.has(flow.type) && !income.has(flow.type))))
      reasons.push("A recorded cash flow has an invalid date, amount or event type.");
    for (const flow of cashFlows) {
      if (flow.grossAmount == null && flow.withholdingTax == null) continue;
      const gross = Number(flow.grossAmount), tax = Number(flow.withholdingTax), net = Number(flow.amount);
      if (!income.has(flow.type) || !money(flow.grossAmount) || !money(flow.withholdingTax) ||
        gross < 0 || tax < 0 || tax > gross ||
        Math.abs(gross - tax - net) > Math.max(0.01, Math.abs(gross) * 1e-7))
        reasons.push("Income, withholding tax and net cash do not reconcile.");
    }
    const currentSourceDate = strictManualLedgerIsoDate(record.currentValuationDate) &&
      record.currentValuationDate! <= input.today ? record.currentValuationDate! : input.today;
    const registerEstimate = registerEstimateFrom(record.currentValue, currentSourceDate,
      !record.orphan && !record.ownerAmbiguous, reasons, marks, record.purchaseDate);
    function boundary(date: string) {
      const same = marks.filter(mark => mark.valuationDate === date);
      if (!same.length) {
        reasons.push(`Recorded ${label} value unavailable for ${date}. Add the exact dated total using ${assetClass === "IIFL" ? "IIFL" : "Promoter"} cash-flow entry; units, prices, purchase value, current value, reported XIRR and edit dates are not substituted.`);
        return null;
      }
      if (new Set(same.map(mark => Number(mark.amount))).size > 1) {
        reasons.push(`Conflicting valuations exist for ${date}. Correct or reverse superseded evidence.`);
        return null;
      }
      const value = Number(same[0].amount);
      if (!money(same[0].amount) || value < 0) return null;
      if (date === input.today && (record.orphan || !money(record.currentValue) ||
        Math.abs(value - Number(record.currentValue)) > 0.01)) {
        reasons.push(`The dated valuation does not reconcile to the current ${label} value.`);
        return null;
      }
      return value;
    }
    type BoundaryValue = { value: number; valuationDate: string; estimated: boolean };
    function asOfBoundary(date: string): BoundaryValue | null {
      // A current dashboard value is an acceptable current mark only for a
      // retained holding. Never use it to reconstruct an earlier boundary.
      const exact = marks.filter(mark => mark.valuationDate === date);
      const eligible = marks.filter(mark => strictManualLedgerIsoDate(mark.valuationDate) &&
        mark.valuationDate <= date && money(mark.amount) && Number(mark.amount) >= 0);
      if (date === input.today && !exact.length && !record.orphan &&
        money(record.currentValue) && Number(record.currentValue) >= 0 && !record.ownerAmbiguous) {
        const latestPriorDate = eligible.reduce((latest, mark) =>
          mark.valuationDate > latest ? mark.valuationDate : latest, "");
        if (latestPriorDate && cashFlows.some(flow => flow.date > latestPriorDate && flow.date <= date)) {
          reasons.push(`Cash flows after the ${latestPriorDate} valuation and through ${date} cannot be reconciled to the current dashboard mark.`);
          return null;
        }
        if (reasons.length) return null;
        return { value: Number(record.currentValue), valuationDate: currentSourceDate, estimated: currentSourceDate !== date };
      }
      if (!eligible.length) {
        reasons.push(`No recorded ${label} value exists on or before ${date}; an opening balance is not inferred.`);
        return null;
      }
      const valuationDate = eligible.reduce((latest, mark) =>
        mark.valuationDate > latest ? mark.valuationDate : latest, eligible[0].valuationDate);
      const same = eligible.filter(mark => mark.valuationDate === valuationDate);
      if (new Set(same.map(mark => Number(mark.amount))).size > 1) {
        reasons.push(`Conflicting valuations exist for ${valuationDate}. Correct or reverse superseded evidence.`);
        return null;
      }
      const value = Number(same[0].amount);
      if (date === input.today && valuationDate === date &&
        (record.orphan || !money(record.currentValue) || Number(record.currentValue) < 0 ||
          Math.abs(value - Number(record.currentValue)) > 0.01)) {
        reasons.push(`The dated valuation does not reconcile to the current ${label} value.`);
        return null;
      }
      return { value, valuationDate, estimated: valuationDate !== date };
    }
    const startBoundary = input.bridgeAsOf ? asOfBoundary(input.from) : null;
    const endBoundary = input.bridgeAsOf
      ? (input.to === input.from ? startBoundary : asOfBoundary(input.to)) : null;
    const valuationEstimated = !!(startBoundary?.estimated || endBoundary?.estimated);
    const startValue = input.bridgeAsOf ? startBoundary?.value ?? null : boundary(input.from);
    const endValue = input.bridgeAsOf
      ? (input.to === input.from ? startValue : endBoundary?.value ?? null)
      : (input.to === input.from ? startValue : boundary(input.to));
    const period = cashFlows.filter(flow => flow.date > input.from && flow.date <= input.to);
    const sum = (set: Set<string>) => period.filter(flow => set.has(flow.type))
      .reduce((total, flow) => total + Number(flow.amount), 0);
    const contributions = period.filter(flow => flow.type === "INVESTMENT" || flow.type === "CONTRIBUTION")
      .reduce((total, flow) => total + Number(flow.amount), 0);
    const taxPayments = period.filter(flow => flow.type === "TAX_PAYMENT")
      .reduce((total, flow) => total + Number(flow.amount), 0);
    const salesAndCapitalReturned = sum(returned), netIncome = sum(income);
    const payouts = period.filter(flow => income.has(flow.type));
    const taxKnown = payouts.every(flow => flow.grossAmount != null && flow.withholdingTax != null);
    const grossIncome = taxKnown ? payouts.reduce((total, flow) => total + Number(flow.grossAmount), 0) : null;
    const withholdingTax = taxKnown ? payouts.reduce((total, flow) => total + Number(flow.withholdingTax), 0) : null;
    const invested = contributions + taxPayments, withdrawn = salesAndCapitalReturned + netIncome;
    const flows = period.map(flow => ({ date: flow.date,
      amount: Number(flow.amount) * (outgoing.has(flow.type) ? -1 : 1) }));
    const status = reasons.length ? "unavailable" as const : "ok" as const;
    const rate = status === "ok" && !valuationEstimated && input.from !== input.to ? calculateXIRR([
      { date: new Date(input.from), amount: -startValue! },
      ...flows.map(flow => ({ date: new Date(flow.date), amount: flow.amount })),
      { date: new Date(input.to), amount: endValue! },
    ]) : null;
    return { key: record.id, name: record.name, assetClass, currency,
      entityId: record.entityId || null, entityName: record.entityName || null, accountId: null, accountName: null,
      status, reasons: [...new Set(reasons)], startValue, endValue,
      startValuationDate: startValue == null ? null : input.bridgeAsOf
        ? startBoundary?.valuationDate ?? null : input.from,
      endValuationDate: endValue == null ? null : input.bridgeAsOf
        ? endBoundary?.valuationDate ?? null : input.to,
      ...(input.bridgeAsOf ? { valuationEstimated } : {}),
      invested, withdrawn,
      gain: status === "ok" && !valuationEstimated ? endValue! - startValue! - invested + withdrawn : null,
      irrPct: rate == null ? null : rate * 100, flows, contributions, salesAndCapitalReturned,
      netIncome, grossIncome, withholdingTax, taxPayments, currentValue: record.currentValue ?? null, registerEstimate };
  });
  return { from: input.from, to: input.to, investments,
    totals: [aggregatePeriodRows(investments, assetClass, "INR", input.from, input.to)],
    basis: input.bridgeAsOf
      ? `Bridge as-of ${label} values use the latest valid recorded valuation on or before each boundary; carried marks retain their actual valuation dates and are estimates. Intervening cash flows must be resolved. Current value is used only as a safe current dashboard mark.`
      : `Exact dated ${label} totals and recorded cash flows only. Units, prices, purchase value, current value, reported XIRR and edit dates are not substituted for period evidence.` };
}

export const buildPromoterHistory = (input: Input) => buildEquityLineHistory(input, "PROMOTER");
export const buildIiflHistory = (input: Input) => buildEquityLineHistory(input, "IIFL");
import { aggregatePeriodRows, type PeriodInvestmentRow } from "@shared/period-report";
import { calculateXIRR } from "@shared/xirr";
import { selectLatestActiveManualValuation, strictManualLedgerIsoDate } from "./manual-asset-ledger";

export type RealEstateHistoryRow = PeriodInvestmentRow & {
  acquisitions: number;
  capitalImprovements: number;
  capitalReturned: number;
  netIncome: number;
  grossIncome: number | null;
  withholdingTax: number | null;
  taxPayments: number;
  currentValue: number | null;
};

type Input = {
  from: string;
  to: string;
  today: string;
  properties: any[];
  cashFlows: any[];
  valuations: any[];
  improvements: any[];
  ownerNames: Map<string, string>;
  bridgeAsOf?: boolean;
};

const outgoing = new Set(["INVESTMENT", "CONTRIBUTION", "TAX_PAYMENT"]);
const capitalReturn = new Set(["WITHDRAWAL", "CAPITAL_DISTRIBUTION", "PRINCIPAL_REPAYMENT"]);
const income = new Set(["DISTRIBUTION", "INTEREST", "DIVIDEND"]);
const money = (value: unknown) => value != null && value !== "" && Number.isFinite(Number(value));

function activeRows(rows: any[]) {
  const superseded = new Set(rows.map(row => row.supersedesId).filter(Boolean));
  return rows.filter(row => row.entryKind !== "REVERSAL" && !superseded.has(row.id));
}

/** Exact property marks and explicit dated evidence; never inferred prices, rent, debt or sale proceeds. */
export function buildRealEstateHistory(input: Input) {
  const properties = [...input.properties];
  const ids = new Set(properties.map(property => property.id));
  for (const evidence of [...input.cashFlows, ...input.valuations]) {
    if (ids.has(evidence.assetId)) continue;
    ids.add(evidence.assetId);
    properties.push({
      id: evidence.assetId,
      propertyName: evidence.assetName || "Removed real-estate property",
      entityId: evidence.entityId || null,
      currentValue: null,
      orphan: true,
    });
  }
  for (const improvement of input.improvements) {
    if (ids.has(improvement.propertyId)) continue;
    ids.add(improvement.propertyId);
    properties.push({
      id: improvement.propertyId,
      propertyName: "Removed property with retained improvement history",
      entityId: improvement.entityId || null,
      currentValue: null,
      orphan: true,
    });
  }

  const investments: RealEstateHistoryRow[] = properties.map(property => {
    const reasons: string[] = [];
    const cashFlows = activeRows(input.cashFlows.filter(flow => flow.assetId === property.id));
    const improvements = activeRows(input.improvements.filter(row => row.propertyId === property.id));
    const selected = selectLatestActiveManualValuation(
      input.valuations.filter(mark => mark.assetId === property.id));
    const marks = selected.active;

    if (selected.malformed) reasons.push("A recorded property valuation has an invalid date or amount.");
    if ([...cashFlows, ...marks, ...improvements].some(row =>
      (row.entityId || null) !== (property.entityId || null) || row.currency !== "INR")) {
      reasons.push("Recorded evidence has a different owner or currency. Reconcile it before reporting this INR property.");
    }
    if (marks.some(mark =>
      !money(mark.amount) || Number(mark.externalInflows || 0) !== 0 ||
      Number(mark.externalOutflows || 0) !== 0)) {
      reasons.push("A property valuation has missing value or embedded capital movements that must be reconciled with the ledgers.");
    }
    if (cashFlows.some(flow =>
      !strictManualLedgerIsoDate(flow.date) || flow.date > input.today || !money(flow.amount) ||
      Number(flow.amount) < 0 ||
      (!outgoing.has(flow.type) && !capitalReturn.has(flow.type) && !income.has(flow.type)))) {
      reasons.push("A recorded property cash flow has an invalid date, amount or event type.");
    }
    if (improvements.some(improvement =>
      !strictManualLedgerIsoDate(improvement.improvementDate) ||
      improvement.improvementDate > input.today ||
      !money(improvement.amount) || Number(improvement.amount) <= 0)) {
      reasons.push("A recorded capital improvement has an invalid date or amount.");
    }
    for (const flow of cashFlows) {
      if (flow.grossAmount == null && flow.withholdingTax == null) continue;
      const gross = Number(flow.grossAmount);
      const tax = Number(flow.withholdingTax);
      const net = Number(flow.amount);
      if (!income.has(flow.type) || !money(flow.grossAmount) || !money(flow.withholdingTax) ||
        gross < 0 || tax < 0 || tax > gross ||
        Math.abs(gross - tax - net) > Math.max(0.01, Math.abs(gross) * 1e-7)) {
        reasons.push("Property income, withholding tax and net cash do not reconcile.");
      }
    }

    function boundary(date: string) {
      if (input.bridgeAsOf && date === input.today && !marks.some(mark => mark.valuationDate === date) &&
        !property.orphan && money(property.currentValue) && Number(property.currentValue) >= 0) {
        return { value: Number(property.currentValue), valuationDate: date, estimated: false, source: "current" };
      }
      const eligible = marks.filter(mark => mark.valuationDate <= date);
      const markDate = input.bridgeAsOf && eligible.length
        ? eligible.reduce((latest, mark) => mark.valuationDate > latest ? mark.valuationDate : latest, eligible[0].valuationDate)
        : date;
      const sameDay = marks.filter(mark => mark.valuationDate === markDate);
      if (!sameDay.length) {
        if (input.bridgeAsOf && date === input.today && !property.orphan &&
          money(property.currentValue) && Number(property.currentValue) >= 0) {
          return { value: Number(property.currentValue), valuationDate: date, estimated: false, source: "current" };
        }
        reasons.push(`Recorded property valuation unavailable for ${date}. Add an exact dated valuation using Property cash-flow entry; purchase price, monthly rent, loan outstanding and property status are not historical valuations.`);
        return null;
      }
      if (new Set(sameDay.map(mark => Number(mark.amount))).size > 1) {
        reasons.push(`Conflicting property valuations exist for ${date}. Correct or reverse the superseded evidence.`);
        return null;
      }
      const value = Number(sameDay[0].amount);
      if (!money(sameDay[0].amount) || value < 0) return null;
      if (date === input.today &&
        (property.orphan || !money(property.currentValue) ||
          Math.abs(value - Number(property.currentValue)) > 0.01)) {
        reasons.push("The dated valuation does not reconcile to the current property value. Removal or sold status is not evidence of a sale or zero balance.");
        return null;
      }
      const estimated = markDate !== date;
      if (input.bridgeAsOf && estimated && (
        cashFlows.some(flow => flow.date > markDate && flow.date <= date) ||
        improvements.some(row => row.improvementDate > markDate && row.improvementDate <= date)
      )) {
        reasons.push(`A cash flow or capital improvement occurred after the ${markDate} valuation and before ${date}; the carried valuation cannot be reconciled.`);
        return null;
      }
      return { value, valuationDate: markDate, estimated, source: "dated" };
    }

    const startBoundary = boundary(input.from);
    const endBoundary = input.to === input.from ? startBoundary : boundary(input.to);
    const startValue = startBoundary?.value ?? null;
    const endValue = endBoundary?.value ?? null;
    const valuationEstimated = !!(startBoundary?.estimated || endBoundary?.estimated);
    const periodFlows = cashFlows.filter(flow => flow.date > input.from && flow.date <= input.to);
    const periodImprovements = improvements.filter(row =>
      row.improvementDate > input.from && row.improvementDate <= input.to);
    const sum = (predicate: (flow: any) => boolean) =>
      periodFlows.filter(predicate).reduce((total, flow) => total + Number(flow.amount), 0);
    const acquisitions = sum(flow => flow.type === "INVESTMENT" || flow.type === "CONTRIBUTION");
    const capitalImprovements = periodImprovements.reduce(
      (total, improvement) => total + Number(improvement.amount), 0);
    const taxPayments = sum(flow => flow.type === "TAX_PAYMENT");
    const returned = sum(flow => capitalReturn.has(flow.type));
    const netIncome = sum(flow => income.has(flow.type));
    const payouts = periodFlows.filter(flow => income.has(flow.type));
    const taxKnown = payouts.every(flow => flow.grossAmount != null && flow.withholdingTax != null);
    const grossIncome = taxKnown
      ? payouts.reduce((total, flow) => total + Number(flow.grossAmount), 0)
      : null;
    const withholdingTax = taxKnown
      ? payouts.reduce((total, flow) => total + Number(flow.withholdingTax), 0)
      : null;
    const invested = acquisitions + capitalImprovements + taxPayments;
    const withdrawn = returned + netIncome;
    const flows = [
      ...periodFlows.map(flow => ({
        date: flow.date,
        amount: Number(flow.amount) * (outgoing.has(flow.type) ? -1 : 1),
      })),
      ...periodImprovements.map(improvement => ({
        date: improvement.improvementDate,
        amount: -Number(improvement.amount),
      })),
    ].sort((a, b) => a.date.localeCompare(b.date));
    const status = reasons.length ? "unavailable" as const : "ok" as const;
    const rate = status === "ok" && !valuationEstimated && input.from !== input.to ? calculateXIRR([
      { date: new Date(input.from), amount: -startValue! },
      ...flows.map(flow => ({ date: new Date(flow.date), amount: flow.amount })),
      { date: new Date(input.to), amount: endValue! },
    ]) : null;

    return {
      key: property.id,
      name: property.propertyName,
      assetClass: "REAL_ESTATE",
      currency: "INR",
      entityId: property.entityId || null,
      entityName: input.ownerNames.get(property.entityId) || null,
      accountId: null,
      accountName: null,
      status,
      reasons: [...new Set(reasons)],
      startValue,
      endValue,
       startValuationDate: startBoundary?.valuationDate ?? null,
       endValuationDate: endBoundary?.valuationDate ?? null,
       valuationEstimated,
       startValuationSource: startBoundary?.source ?? null,
       endValuationSource: endBoundary?.source ?? null,
      invested,
      withdrawn,
       gain: status === "ok" && !valuationEstimated ? endValue! - startValue! - invested + withdrawn : null,
      irrPct: rate == null ? null : rate * 100,
      flows,
      acquisitions,
      capitalImprovements,
      capitalReturned: returned,
      netIncome,
      grossIncome,
      withholdingTax,
      taxPayments,
      currentValue: property.currentValue ?? null,
    };
  });

  return {
    from: input.from,
    to: input.to,
    investments,
    totals: investments.length
      ? [aggregatePeriodRows(investments, "REAL_ESTATE", "INR", input.from, input.to)]
      : [],
    basis: `Exact dated property valuations, recorded cash flows and retained capital improvements only. Purchase price/date, monthly rent, loan balance, status and edit timestamps are not substituted for period evidence. Rent, expense, debt-flow and sale completeness is not verified.${input.bridgeAsOf ? " Bridge mode carries the latest prior mark only when no recorded movement or capital improvement intervenes; actual mark dates are shown and estimated-boundary returns are suppressed." : ""}`,
  };
}
import { aggregatePeriodRows, type PeriodInvestmentRow } from "@shared/period-report";
import { insuranceInvestmentValue, resolvedInsurancePurpose } from "@shared/insurance-policy";
import { calculateXIRR } from "@shared/xirr";
import { selectLatestActiveManualValuation, strictManualLedgerIsoDate } from "./manual-asset-ledger";

export type InsuranceInvestmentHistoryRow = PeriodInvestmentRow & {
  contributions: number;
  capitalReturned: number;
  netIncome: number;
  grossIncome: number | null;
  withholdingTax: number | null;
  taxPayments: number;
  currentValue: number | null;
  archived: boolean;
};

type Input = {
  from: string;
  to: string;
  today: string;
  policies: any[];
  cashFlows: any[];
  valuations: any[];
  ownerNames: Map<string, string>;
  bridgeAsOf?: boolean;
};

const outgoing = new Set(["INVESTMENT", "CONTRIBUTION", "TAX_PAYMENT"]);
const capitalReturn = new Set(["WITHDRAWAL", "CAPITAL_DISTRIBUTION", "PRINCIPAL_REPAYMENT"]);
const income = new Set(["DISTRIBUTION", "DIVIDEND", "INTEREST"]);
const money = (value: unknown) => value != null && value !== "" && Number.isFinite(Number(value));

function activeRows(rows: any[]) {
  const superseded = new Set(rows.map(row => row.supersedesId).filter(Boolean));
  return rows.filter(row => row.entryKind !== "REVERSAL" && !superseded.has(row.id));
}

/** Investment-linked insurance history from exact marks and explicit movements only. */
export function buildInsuranceInvestmentHistory(input: Input) {
  const policies = input.policies
    .filter(policy => resolvedInsurancePurpose(policy) === "INVESTMENT")
    .map(policy => ({ ...policy, orphan: false }));
  const ids = new Set(policies.map(policy => policy.id));
  for (const evidence of [...input.cashFlows, ...input.valuations]) {
    if (ids.has(evidence.assetId)) continue;
    ids.add(evidence.assetId);
    policies.push({
      id: evidence.assetId,
      policyName: evidence.assetName || "Removed investment-linked policy",
      entityId: evidence.entityId || null,
      fundValue: null,
      currentValue: null,
      archivedAt: null,
      orphan: true,
    });
  }

  const investments: InsuranceInvestmentHistoryRow[] = policies.map(policy => {
    const reasons: string[] = [];
    const cashFlows = activeRows(input.cashFlows.filter(flow => flow.assetId === policy.id));
    const selected = selectLatestActiveManualValuation(
      input.valuations.filter(mark => mark.assetId === policy.id));
    const marks = selected.active;
    const currentValue = policy.orphan ? null : insuranceInvestmentValue(policy);
    const archived = !!policy.archivedAt;

    if (selected.malformed) reasons.push("A recorded policy valuation has an invalid date or amount.");
    if ([...cashFlows, ...marks].some(row =>
      (row.entityId || null) !== (policy.entityId || null) || row.currency !== "INR")) {
      reasons.push("Recorded evidence has a different owner or currency. Reconcile it before reporting this INR policy.");
    }
    if (marks.some(mark =>
      !money(mark.amount) || Number(mark.externalInflows || 0) !== 0 ||
      Number(mark.externalOutflows || 0) !== 0)) {
      reasons.push("A policy valuation has missing value or embedded capital movements that must be reconciled with the cash-flow ledger.");
    }
    if (cashFlows.some(flow =>
      !strictManualLedgerIsoDate(flow.date) || flow.date > input.today || !money(flow.amount) ||
      Number(flow.amount) < 0 ||
      (!outgoing.has(flow.type) && !capitalReturn.has(flow.type) && !income.has(flow.type)))) {
      reasons.push("A recorded investment-policy cash flow has an invalid date, amount or event type.");
    }
    for (const flow of cashFlows) {
      if (flow.grossAmount == null && flow.withholdingTax == null) continue;
      const gross = Number(flow.grossAmount);
      const tax = Number(flow.withholdingTax);
      const net = Number(flow.amount);
      if (!income.has(flow.type) || !money(flow.grossAmount) || !money(flow.withholdingTax) ||
        gross < 0 || tax < 0 || tax > gross ||
        Math.abs(gross - tax - net) > Math.max(0.01, Math.abs(gross) * 1e-7)) {
        reasons.push("Policy income, withholding tax and net cash do not reconcile.");
      }
    }

    function boundary(date: string) {
      if (input.bridgeAsOf && date === input.today && !marks.some(mark => mark.valuationDate === date) &&
        !policy.orphan && !archived && money(currentValue) && Number(currentValue) >= 0) {
        return { value: Number(currentValue), valuationDate: date, estimated: false, source: "current" };
      }
      const eligible = marks.filter(mark => mark.valuationDate <= date);
      const markDate = input.bridgeAsOf && eligible.length
        ? eligible.reduce((latest, mark) => mark.valuationDate > latest ? mark.valuationDate : latest, eligible[0].valuationDate)
        : date;
      const sameDay = marks.filter(mark => mark.valuationDate === markDate);
      if (!sameDay.length) {
        if (input.bridgeAsOf && date === input.today && !policy.orphan && !archived &&
          money(currentValue) && Number(currentValue) >= 0) {
          return { value: Number(currentValue), valuationDate: date, estimated: false, source: "current" };
        }
        reasons.push(`Recorded investment-policy valuation unavailable for ${date}. Add the exact fund or surrender value using Investment policy cash-flow entry; premiums, cover, dates, units, NAV, maturity and status are not dated policy values.`);
        return null;
      }
      if (new Set(sameDay.map(mark => Number(mark.amount))).size > 1) {
        reasons.push(`Conflicting investment-policy valuations exist for ${date}. Correct or reverse the superseded evidence.`);
        return null;
      }
      const value = Number(sameDay[0].amount);
      if (!money(sameDay[0].amount) || value < 0) return null;
      if (date === input.today &&
        (policy.orphan || archived || Math.abs(value - Number(currentValue)) > 0.01)) {
        reasons.push("The dated valuation does not reconcile to a current investment policy's fund or surrender value. Archival, expiry, maturity or removal is not evidence of proceeds or a zero balance.");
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
    const sum = (predicate: (flow: any) => boolean) =>
      period.filter(predicate).reduce((total, flow) => total + Number(flow.amount), 0);
    const contributions = sum(flow => flow.type === "INVESTMENT" || flow.type === "CONTRIBUTION");
    const taxPayments = sum(flow => flow.type === "TAX_PAYMENT");
    const returned = sum(flow => capitalReturn.has(flow.type));
    const netIncome = sum(flow => income.has(flow.type));
    const payouts = period.filter(flow => income.has(flow.type));
    const taxKnown = payouts.every(flow => flow.grossAmount != null && flow.withholdingTax != null);
    const grossIncome = taxKnown
      ? payouts.reduce((total, flow) => total + Number(flow.grossAmount), 0)
      : null;
    const withholdingTax = taxKnown
      ? payouts.reduce((total, flow) => total + Number(flow.withholdingTax), 0)
      : null;
    const invested = contributions + taxPayments;
    const withdrawn = returned + netIncome;
    const flows = period.map(flow => ({
      date: flow.date,
      amount: Number(flow.amount) * (outgoing.has(flow.type) ? -1 : 1),
    }));
    const status = reasons.length ? "unavailable" as const : "ok" as const;
    const rate = status === "ok" && !valuationEstimated && input.from !== input.to ? calculateXIRR([
      { date: new Date(input.from), amount: -startValue! },
      ...flows.map(flow => ({ date: new Date(flow.date), amount: flow.amount })),
      { date: new Date(input.to), amount: endValue! },
    ]) : null;

    return {
      key: policy.id,
      name: policy.policyName,
      assetClass: "INSURANCE_INVESTMENT",
      currency: "INR",
      entityId: policy.entityId || null,
      entityName: input.ownerNames.get(policy.entityId) || null,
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
      contributions,
      capitalReturned: returned,
      netIncome,
      grossIncome,
      withholdingTax,
      taxPayments,
      currentValue,
      archived,
    };
  });

  return {
    from: input.from,
    to: input.to,
    investments,
    totals: investments.length
      ? [aggregatePeriodRows(investments, "INSURANCE_INVESTMENT", "INR", input.from, input.to)]
      : [],
    basis: `Investment-linked policies only, using exact dated fund or surrender values and recorded cash flows. Protection cover is excluded. Premium amount/frequency, cover, policy dates, units, NAV, maturity, status and document dates are not substituted for period evidence. Premium, benefit, withdrawal, surrender and maturity completeness is not verified.${input.bridgeAsOf ? " Bridge mode carries the latest prior mark only when no recorded movement intervenes; actual mark dates are shown and estimated-boundary returns are suppressed." : ""}`,
  };
}
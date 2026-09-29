import { aggregatePeriodRows, type PeriodInvestmentRow } from "@shared/period-report";
import { calculateXIRR } from "@shared/xirr";
import { selectLatestActiveManualValuation, strictManualLedgerIsoDate } from "./manual-asset-ledger";

export type PrivateEquityHistoryRow = PeriodInvestmentRow & {
  contributions: number;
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
  funds: any[];
  cashFlows: any[];
  valuations: any[];
  ownerNames: Map<string, string>;
  bridgeAsOf?: boolean;
};

const outgoing = new Set(["INVESTMENT", "CONTRIBUTION", "TAX_PAYMENT"]);
const capitalReturn = new Set(["CAPITAL_DISTRIBUTION", "PRINCIPAL_REPAYMENT", "WITHDRAWAL"]);
const income = new Set(["DISTRIBUTION", "DIVIDEND", "INTEREST"]);
const money = (value: unknown) => value != null && value !== "" && Number.isFinite(Number(value));

function activeRows(rows: any[]) {
  const superseded = new Set(rows.map(row => row.supersedesId).filter(Boolean));
  return rows.filter(row => row.entryKind !== "REVERSAL" && !superseded.has(row.id));
}

/** Private-equity history from exact fund marks and explicit cash flows, never cumulative register fields. */
export function buildPrivateEquityHistory(input: Input) {
  const funds = [...input.funds];
  const ids = new Set(funds.map(fund => fund.id));
  for (const evidence of [...input.cashFlows, ...input.valuations]) {
    if (ids.has(evidence.assetId)) continue;
    ids.add(evidence.assetId);
    funds.push({
      id: evidence.assetId,
      fundName: evidence.assetName || "Removed private-equity fund",
      entityId: evidence.entityId || null,
      currency: evidence.currency,
      nav: null,
      orphan: true,
    });
  }

  const investments: PrivateEquityHistoryRow[] = funds.map(fund => {
    const reasons: string[] = [];
    const currency = /^[A-Z]{3}$/.test(String(fund.currency || "").toUpperCase())
      ? String(fund.currency).toUpperCase()
      : "";
    const cashFlows = activeRows(input.cashFlows.filter(flow => flow.assetId === fund.id));
    const selected = selectLatestActiveManualValuation(input.valuations.filter(mark => mark.assetId === fund.id));
    const marks = selected.active;

    if (!currency) reasons.push("The fund currency is missing or invalid.");
    if (selected.malformed) reasons.push("A recorded valuation has an invalid date or amount.");
    if ([...cashFlows, ...marks].some(row =>
      (row.entityId || null) !== (fund.entityId || null) || row.currency !== currency)) {
      reasons.push("Recorded evidence has a different owner or currency. Reconcile it before reporting this fund.");
    }
    if (marks.some(mark =>
      !money(mark.amount) || Number(mark.externalInflows || 0) !== 0 || Number(mark.externalOutflows || 0) !== 0)) {
      reasons.push("A valuation has missing value or embedded capital movements that must be reconciled with the cash-flow ledger.");
    }
    if (cashFlows.some(flow =>
      !strictManualLedgerIsoDate(flow.date) || flow.date > input.today || !money(flow.amount) ||
      Number(flow.amount) < 0 ||
      (!outgoing.has(flow.type) && !capitalReturn.has(flow.type) && !income.has(flow.type)))) {
      reasons.push("A recorded cash flow has an invalid date, amount or event type.");
    }
    for (const flow of cashFlows) {
      if (flow.grossAmount == null && flow.withholdingTax == null) continue;
      const gross = Number(flow.grossAmount);
      const tax = Number(flow.withholdingTax);
      const net = Number(flow.amount);
      if (!income.has(flow.type) || !money(flow.grossAmount) || !money(flow.withholdingTax) ||
        gross < 0 || tax < 0 || tax > gross ||
        Math.abs(gross - tax - net) > Math.max(0.01, Math.abs(gross) * 1e-7)) {
        reasons.push("Income, withholding tax and net cash do not reconcile.");
      }
    }

    function boundary(date: string) {
      if (input.bridgeAsOf && date === input.today && !marks.some(mark => mark.valuationDate === date) &&
        !fund.orphan && money(fund.nav) && Number(fund.nav) >= 0) {
        return { value: Number(fund.nav), valuationDate: date, estimated: false, source: "current" };
      }
      const eligible = marks.filter(mark => mark.valuationDate <= date);
      const markDate = input.bridgeAsOf && eligible.length
        ? eligible.reduce((latest, mark) => mark.valuationDate > latest ? mark.valuationDate : latest, eligible[0].valuationDate)
        : date;
      const sameDay = marks.filter(mark => mark.valuationDate === markDate);
      if (!sameDay.length) {
        if (input.bridgeAsOf && date === input.today && !fund.orphan && money(fund.nav) && Number(fund.nav) >= 0) {
          return { value: Number(fund.nav), valuationDate: date, estimated: false, source: "current" };
        }
        reasons.push(`Recorded fund valuation unavailable for ${date}. Add the exact statement NAV using Private-equity cash-flow entry; commitment, called capital, distributions, TVPI and reported XIRR are not dated valuations.`);
        return null;
      }
      if (new Set(sameDay.map(mark => Number(mark.amount))).size > 1) {
        reasons.push(`Conflicting fund valuations exist for ${date}. Correct or reverse the superseded evidence.`);
        return null;
      }
      const value = Number(sameDay[0].amount);
      if (!money(sameDay[0].amount) || value < 0) return null;
      if (date === input.today &&
        (fund.orphan || !money(fund.nav) || Math.abs(value - Number(fund.nav)) > 0.01)) {
        reasons.push("The dated valuation does not reconcile to the current fund NAV. A removed or realized fund is not evidence of a zero balance.");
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
    const capitalReturned = sum(flow => capitalReturn.has(flow.type));
    const netIncome = sum(flow => income.has(flow.type));
    const payouts = period.filter(flow => income.has(flow.type));
    const taxKnown = payouts.every(flow => flow.grossAmount != null && flow.withholdingTax != null);
    const grossIncome = taxKnown ? payouts.reduce((total, flow) => total + Number(flow.grossAmount), 0) : null;
    const withholdingTax = taxKnown ? payouts.reduce((total, flow) => total + Number(flow.withholdingTax), 0) : null;
    const invested = contributions + taxPayments;
    const withdrawn = capitalReturned + netIncome;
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
      key: fund.id,
      name: fund.fundName,
      assetClass: "PRIVATE_EQUITY",
      currency: currency || "INR",
      entityId: fund.entityId || null,
      entityName: input.ownerNames.get(fund.entityId) || null,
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
      capitalReturned,
      netIncome,
      grossIncome,
      withholdingTax,
      taxPayments,
      currentValue: fund.nav ?? null,
    };
  });

  return {
    from: input.from,
    to: input.to,
    investments,
    totals: [...new Set(investments.map(row => row.currency))].map(currency =>
      aggregatePeriodRows(investments.filter(row => row.currency === currency),
        "PRIVATE_EQUITY", currency, input.from, input.to)),
    basis: `Exact dated fund valuations and recorded cash flows only. Commitment, called capital, cumulative distributions, TVPI and reported XIRR are not substituted for period evidence. Distribution completeness is not verified.${input.bridgeAsOf ? " Bridge mode carries the latest prior mark only when no recorded movement intervenes; actual mark dates are shown and estimated-boundary returns are suppressed." : ""}`,
  };
}
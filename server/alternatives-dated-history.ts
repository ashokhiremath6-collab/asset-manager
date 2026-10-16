import { aggregatePeriodRows, type PeriodInvestmentRow } from "@shared/period-report";
import { calculateXIRR } from "@shared/xirr";
import { parseSnapshotAsOf } from "./gains-statement";
import { activeCashFlows, cashFlowScopeIssue } from "./pms-cash-flow-xirr";
import { registerEstimateFrom } from "./manual-asset-ledger";

export type AlternativesHistoryRow = PeriodInvestmentRow & {
  contributions: number;
  capitalReturned: number;
  netIncome: number;
  grossIncome: number | null;
  withholdingTax: number | null;
  taxPayments: number;
};

type Input = {
  from: string;
  to: string;
  today: string;
  portfolios: any[];
  snapshots: any[];
  cashFlows: any[];
  ownerNames: Map<string, string>;
  bridgeAsOf?: boolean;
  allowRegisterEstimates?: boolean;
};

const outgoing = new Set(["INVESTMENT", "CONTRIBUTION", "TAX_PAYMENT"]);
const returned = new Set(["WITHDRAWAL", "CAPITAL_DISTRIBUTION", "PRINCIPAL_REPAYMENT"]);
const income = new Set(["DISTRIBUTION", "DIVIDEND", "INTEREST"]);
const money = (value: unknown) => value != null && value !== "" && Number.isFinite(Number(value));

/** Exact portfolio snapshots and the native Alternatives cash-flow ledger only. */
export function buildAlternativesHistory(input: Input) {
  const rows: AlternativesHistoryRow[] = input.portfolios.map(portfolio => {
    const reasons: string[] = [];
    const currency = /^[A-Z]{3}$/.test(String(portfolio.currency || "").trim().toUpperCase())
      ? String(portfolio.currency).trim().toUpperCase() : "";
    if (!currency) reasons.push("The Alternatives portfolio currency is missing or invalid.");

    const portfolioSnapshots = input.snapshots.filter(snapshot => snapshot.portfolioId === portfolio.id);
    const allFlows = input.cashFlows.filter(flow => flow.portfolioId === portfolio.id);
    const cashFlows = activeCashFlows(allFlows);
    const scope = { currency: currency || "INR", entityId: portfolio.entityId || null, portfolioIds: [portfolio.id] };
    if (cashFlows.some(flow => cashFlowScopeIssue(flow, scope))) {
      reasons.push("Recorded cash-flow evidence has a different owner, currency, or portfolio.");
    }
    if (cashFlows.some(flow => {
      const date = parseSnapshotAsOf(flow.date);
      return !date || date > input.today || !money(flow.amount) || Number(flow.amount) < 0
        || (!outgoing.has(flow.type) && !returned.has(flow.type) && !income.has(flow.type));
    })) {
      reasons.push("A recorded cash flow has an invalid date, amount, or event type.");
    }
    for (const flow of cashFlows) {
      if (flow.grossAmount == null && flow.withholdingTax == null) continue;
      const gross = Number(flow.grossAmount), tax = Number(flow.withholdingTax), net = Number(flow.amount);
      if (!income.has(flow.type) || !money(flow.grossAmount) || !money(flow.withholdingTax)
        || gross < 0 || tax < 0 || tax > gross
        || Math.abs(gross - tax - net) > Math.max(0.01, Math.abs(gross) * 1e-7)) {
        reasons.push("Income, withholding tax, and net cash do not reconcile.");
      }
    }

    const validationReasons = [...reasons];
    function boundary(date: string) {
      const eligible = portfolioSnapshots.filter(snapshot => {
        const asOf = parseSnapshotAsOf(snapshot.asOfDate);
        return !!asOf && asOf <= date;
      });
      const markDate = input.bridgeAsOf && eligible.length
        ? eligible.reduce((latest, snapshot) => {
          const asOf = parseSnapshotAsOf(snapshot.asOfDate)!;
          return asOf > latest ? asOf : latest;
        }, parseSnapshotAsOf(eligible[0].asOfDate)!)
        : date;
      const same = portfolioSnapshots.filter(snapshot => parseSnapshotAsOf(snapshot.asOfDate) === markDate);
      if (!same.length) {
        reasons.push(`Recorded Alternatives valuation unavailable for ${date}. Add an exact dated valuation or statement; acquisition cost and reported XIRR are not valuation evidence.`);
        return null;
      }
      const values = same.map(snapshot => Number(snapshot.totalValue));
      if (same.some(snapshot => !money(snapshot.totalValue)) || values.some(value => !Number.isFinite(value) || value < 0)) {
        reasons.push(`An Alternatives valuation for ${date} has a missing or invalid total value.`);
        return null;
      }
      if (new Set(values).size > 1) {
        reasons.push(`Conflicting Alternatives valuations exist for ${date}. Reconcile the statements before reporting this portfolio.`);
        return null;
      }
      const estimated = markDate !== date;
      return { value: values[0], valuationDate: markDate, estimated };
    }

    const startBoundary = boundary(input.from);
    const endBoundary = input.to === input.from ? startBoundary : boundary(input.to);
    const startValue = startBoundary?.value ?? null;
    const endValue = endBoundary?.value ?? null;
    const valuationEstimated = !!(startBoundary?.estimated || endBoundary?.estimated);
    const latestSnapshot = [...portfolioSnapshots].sort((a, b) =>
      (parseSnapshotAsOf(b.asOfDate) || "").localeCompare(parseSnapshotAsOf(a.asOfDate) || ""))[0];
    // Only the explicitly approximate Dashboard estimate may carry a recorded
    // value back to an otherwise missing boundary. Never substitute cost.
    const registerEstimate = input.allowRegisterEstimates ? registerEstimateFrom(
      latestSnapshot?.totalValue, input.today, !!currency, validationReasons,
      portfolioSnapshots.map(snapshot => ({
        valuationDate: parseSnapshotAsOf(snapshot.asOfDate) || "",
        amount: snapshot.totalValue,
      })),
      portfolio.acquisitionDate || portfolio.purchaseDate,
    ) : undefined;
    const period = cashFlows.filter(flow => {
      const date = parseSnapshotAsOf(flow.date);
      return !!date && date > input.from && date <= input.to;
    });
    const sum = (types: Set<string>) => period.filter(flow => types.has(flow.type))
      .reduce((total, flow) => total + Number(flow.amount), 0);
    const contributions = period.filter(flow => flow.type === "INVESTMENT" || flow.type === "CONTRIBUTION")
      .reduce((total, flow) => total + Number(flow.amount), 0);
    const taxPayments = period.filter(flow => flow.type === "TAX_PAYMENT")
      .reduce((total, flow) => total + Number(flow.amount), 0);
    const capitalReturned = sum(returned);
    const netIncome = sum(income);
    const payouts = period.filter(flow => income.has(flow.type));
    const taxKnown = payouts.every(flow => flow.grossAmount != null && flow.withholdingTax != null);
    const grossIncome = taxKnown ? payouts.reduce((total, flow) => total + Number(flow.grossAmount), 0) : null;
    const withholdingTax = taxKnown
      ? payouts.reduce((total, flow) => total + Number(flow.withholdingTax), 0) : null;
    const invested = contributions + taxPayments;
    const withdrawn = capitalReturned + netIncome;
    const flows = period.map(flow => ({
      date: parseSnapshotAsOf(flow.date)!,
      amount: Number(flow.amount) * (outgoing.has(flow.type) ? -1 : 1),
    }));
    const status = reasons.length ? "unavailable" as const : "ok" as const;
    const rate = status === "ok" && !valuationEstimated && input.from !== input.to ? calculateXIRR([
      { date: new Date(`${input.from}T00:00:00Z`), amount: -startValue! },
      ...flows.map(flow => ({ date: new Date(`${flow.date}T00:00:00Z`), amount: flow.amount })),
      { date: new Date(`${input.to}T00:00:00Z`), amount: endValue! },
    ]) : null;

    return {
      key: portfolio.id,
      name: portfolio.name,
      assetClass: "ALTERNATIVES",
      currency: currency || "INR",
      entityId: portfolio.entityId || null,
      entityName: input.ownerNames.get(portfolio.entityId) || null,
      accountId: portfolio.id,
      accountName: portfolio.name,
      status,
      reasons: [...new Set(reasons)],
      startValue,
      endValue,
      startValuationDate: startBoundary?.valuationDate ?? null,
      endValuationDate: endBoundary?.valuationDate ?? null,
      valuationEstimated,
      registerEstimate,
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
    };
  });

  return {
    from: input.from,
    to: input.to,
    investments: rows,
    totals: [...new Set(rows.map(row => row.currency))].map(currency =>
      aggregatePeriodRows(rows.filter(row => row.currency === currency),
        "ALTERNATIVES", currency, input.from, input.to)),
    basis: `Exact dated Alternatives snapshots and recorded native cash flows only. Acquisition cost, latest value, and reported XIRR are not substituted for missing boundary valuations.${input.bridgeAsOf ? " Bridge mode carries the latest prior snapshot until the next saved snapshot; actual snapshot dates are shown and estimated-boundary returns are suppressed." : ""}`,
  };
}
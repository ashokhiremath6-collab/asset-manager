import { calculateXIRR } from "@shared/xirr";

export interface PmsCashFlowForXirr {
  id?: string | null;
  date: string;
  amount: number;
  grossAmount?: number | null;
  withholdingTax?: number | null;
  type: string;
  entryKind?: string | null;
  supersedesId?: string | null;
}

export interface PmsReportedHolding {
  currentValue?: number | null;
  irr?: number | null;
  rawRowJson?: unknown;
}

const CONTRIBUTION_TYPES = new Set(["INVESTMENT", "CONTRIBUTION"]);
const RETURN_TYPES = new Set([
  "WITHDRAWAL",
  "DISTRIBUTION",
  "CAPITAL_DISTRIBUTION",
  "INTEREST",
  "DIVIDEND",
  "PRINCIPAL_REPAYMENT",
]);
const GROSS_INCOME_TYPES = new Set(["INTEREST", "DIVIDEND"]);

function isoDate(raw: string | null | undefined): Date | null {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const date = new Date(`${raw}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === raw
    ? date
    : null;
}

export function activeCashFlows<T extends PmsCashFlowForXirr>(flows: T[]): T[] {
  const superseded = new Set(
    flows
      .map((flow) => flow.supersedesId)
      .filter((id): id is string => typeof id === "string" && id.length > 0),
  );
  return flows.filter((flow) =>
    flow.entryKind !== "REVERSAL" && (!flow.id || !superseded.has(flow.id)));
}

export function selectReportedPmsXirrPct(
  snapshotSinceInceptionPct: number | null | undefined,
  holdings: PmsReportedHolding[],
): { valuePct: number | null; source: "STATEMENT_XIRR" | "SNAPSHOT_SINCE_INCEPTION" | null } {
  const explicitMandateHolding = holdings.find((holding) => {
    const raw = holding.rawRowJson;
    return !!raw
      && typeof raw === "object"
      && (raw as Record<string, unknown>).isPmsMandate === true
      && holding.irr != null
      && Number.isFinite(Number(holding.irr));
  });
  const singleSummaryHolding = holdings.length === 1
    && holdings[0]?.irr != null
    && Number.isFinite(Number(holdings[0].irr))
    ? holdings[0]
    : null;
  const statementXirr = explicitMandateHolding ?? singleSummaryHolding;
  if (statementXirr) {
    return { valuePct: Number(statementXirr.irr), source: "STATEMENT_XIRR" };
  }
  const sinceInception = Number(snapshotSinceInceptionPct);
  if (snapshotSinceInceptionPct != null && Number.isFinite(sinceInception)) {
    return { valuePct: sinceInception, source: "SNAPSHOT_SINCE_INCEPTION" };
  }
  return { valuePct: null, source: null };
}

export function buildPmsFundGroupKey(input: {
  name: string;
  entityId?: string | null;
  currency?: string | null;
}): string {
  const normalizedName = input.name.trim().replace(/\s+/g, " ").toUpperCase();
  const normalizedCurrency = String(input.currency || "INR").trim().toUpperCase();
  return `${normalizedName}::${input.entityId || ""}::${normalizedCurrency}`;
}

export function calculatePmsXirrComparison(input: {
  flows: PmsCashFlowForXirr[];
  currentValue: number;
  terminalDate: string | null;
  reportedXirrPct?: number | null;
  includeCashFlows?: boolean;
  /** Existing purchase evidence that the opening investment must cover. Never invent an opening flow. */
  expectedOpeningDate?: string | null;
}) {
  const terminalDate = isoDate(input.terminalDate);
  const terminalDateMs = terminalDate?.getTime() ?? 0;
  const preTaxCashFlows: { date: Date; amount: number }[] = [];
  const postTaxCashFlows: { date: Date; amount: number }[] = [];

  let totalInvested = 0;
  let totalReturned = 0;
  let totalGrossReturned = 0;
  let totalTaxPaid = 0;
  let explicitTaxPaid = 0;
  let includedFlowCount = 0;
  let afterValuationFlowCount = 0;
  let invalidFlowCount = 0;

  const activeFlows = activeCashFlows(input.flows);
  for (const flow of activeFlows) {
    const date = isoDate(flow.date);
    const amount = Number(flow.amount);
    if (!date || !Number.isFinite(amount) || amount <= 0) {
      invalidFlowCount++;
      continue;
    }
    if (terminalDateMs > 0 && date.getTime() > terminalDateMs) {
      afterValuationFlowCount++;
      continue;
    }

    if (CONTRIBUTION_TYPES.has(flow.type)) {
      preTaxCashFlows.push({ date, amount: -amount });
      postTaxCashFlows.push({ date, amount: -amount });
      totalInvested += amount;
      includedFlowCount++;
      continue;
    }

    if (RETURN_TYPES.has(flow.type)) {
      const grossCandidate = Number(flow.grossAmount);
      const grossAmount = GROSS_INCOME_TYPES.has(flow.type)
        && Number.isFinite(grossCandidate)
        && grossCandidate >= amount
        ? grossCandidate
        : amount;
      preTaxCashFlows.push({ date, amount: grossAmount });
      postTaxCashFlows.push({ date, amount });
      totalGrossReturned += grossAmount;
      totalReturned += amount;
      totalTaxPaid += Math.max(0, grossAmount - amount);
      includedFlowCount++;
      continue;
    }

    if (flow.type === "TAX_PAYMENT") {
      postTaxCashFlows.push({ date, amount: -amount });
      totalTaxPaid += amount;
      explicitTaxPaid += amount;
      includedFlowCount++;
      continue;
    }

    invalidFlowCount++;
  }

  const currentValue = Number(input.currentValue);
  if (terminalDate && Number.isFinite(currentValue) && currentValue > 0) {
    preTaxCashFlows.push({ date: terminalDate, amount: currentValue });
    postTaxCashFlows.push({ date: terminalDate, amount: currentValue });
  }

  const hasCompleteValuation = !!terminalDate
    && Number.isFinite(currentValue)
    && currentValue >= 0;
  const expectedOpeningDate = isoDate(input.expectedOpeningDate);
  const missingOpeningInvestment = !!expectedOpeningDate && !activeFlows.some(flow => {
    const date = isoDate(flow.date);
    return CONTRIBUTION_TYPES.has(flow.type) && date != null
      && date.getTime() <= expectedOpeningDate.getTime()
      && date.getTime() <= terminalDateMs && Number(flow.amount) > 0;
  });
  const canCalculate = invalidFlowCount === 0 && hasCompleteValuation && !missingOpeningInvestment;
  const calculatedXirr = canCalculate && preTaxCashFlows.length >= 2
    ? calculateXIRR(preTaxCashFlows)
    : null;
  const calculatedPostTaxXirr = canCalculate && postTaxCashFlows.length >= 2
    ? calculateXIRR(postTaxCashFlows)
    : null;
  const reportedXirr = input.reportedXirrPct != null
    && Number.isFinite(Number(input.reportedXirrPct))
    ? Number(input.reportedXirrPct) / 100
    : null;

  return {
    ...(input.includeCashFlows ? {
      xirrCashFlows: canCalculate ? postTaxCashFlows.map(flow => ({
        date: flow.date.toISOString().slice(0, 10), amount: flow.amount,
      })) : [],
    } : {}),
    calculatedXirr,
    calculatedPostTaxXirr,
    reportedXirr,
    variancePercentagePoints:
      calculatedXirr != null && reportedXirr != null
        ? (calculatedXirr - reportedXirr) * 100
        : null,
    totalInvested,
    totalReturned,
    totalGrossReturned,
    totalTaxPaid,
    netInvested: totalInvested - totalReturned,
    absoluteGain: totalInvested > 0 ? currentValue + totalGrossReturned - totalInvested : null,
    postTaxAbsoluteGain:
      totalInvested > 0 ? currentValue + totalReturned - totalInvested - explicitTaxPaid : null,
    activeFlowCount: activeFlows.length,
    includedFlowCount,
    afterValuationFlowCount,
    invalidFlowCount,
    missingOpeningInvestment,
  };
}
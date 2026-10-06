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
  currency?: string | null;
  entityId?: string | null;
  portfolioId?: string | null;
  tenantId?: string | null;
  fundGroupKey?: string | null;
  sourceType?: string | null;
  description?: string | null;
  evidenceReference?: string | null;
  /** Read-time flags, never persisted financial transactions. */
  pmsLedger?: boolean;
  deduplicationIssue?: string | null;
  duplicateStatementFlows?: Array<{ id?: string | null; date: string; type: string; amount: number; description?: string | null }>;
}

export type CashFlowScope = {
  currency: string;
  entityId?: string | null;
  portfolioIds?: string[];
};

/** Parent identity is authoritative; never silently drop contradictory money. */
export function cashFlowScopeIssue(flow: PmsCashFlowForXirr, scope?: CashFlowScope): string | null {
  if (flow.deduplicationIssue) return flow.deduplicationIssue;
  if (!scope) return null;
  if (flow.currency && flow.currency.trim().toUpperCase() !== scope.currency.trim().toUpperCase()) {
    return "Saved cash-flow currency conflicts with this asset. Review the original entries before calculating XIRR.";
  }
  if (scope.entityId !== undefined && flow.entityId && flow.entityId !== scope.entityId) {
    return "Saved cash-flow ownership conflicts with this asset. Review the original entries before calculating XIRR.";
  }
  if (scope.portfolioIds && flow.portfolioId && !scope.portfolioIds.includes(flow.portfolioId)) {
    return "Saved cash flows belong to a different investment account. Review the original links before calculating XIRR.";
  }
  return null;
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

export function activeCashFlows<T extends PmsCashFlowForXirr>(flows: T[], pms?: boolean): T[] {
  const superseded = new Set(
    flows
      .map((flow) => flow.supersedesId)
      .filter((id): id is string => typeof id === "string" && id.length > 0),
  );
  const active = flows.filter((flow) =>
    flow.entryKind !== "REVERSAL" && (!flow.id || !superseded.has(flow.id)));
  return pms === true || (pms !== false && active.some(flow => flow.pmsLedger))
    ? reconcilePmsContributionDuplicates(active).flows : active;
}

export function pmsContributionReference(flow: Pick<PmsCashFlowForXirr, "evidenceReference" | "description">): string | null {
  const explicit = flow.evidenceReference?.trim().toUpperCase();
  return explicit && /^[A-Z0-9]{12,32}$/.test(explicit) ? explicit
    : flow.description?.toUpperCase().match(/\bUTR(?:\s+REFERENCE)?(?:\s+NUMBER)?\s*[:#-]?\s*([A-Z0-9]{12,32})\b/)?.[1] || null;
}

/** Exact paise and a unique manual/statement pair within three calendar days.
 * Retain the bank-transfer date and both sources. Never merge two manual
 * transfers, other payment types, conflicting references or ambiguous pairs.
 * Call only on a PMS ledger (or a caller-validated mandate import).
 */
export function reconcilePmsContributionDuplicates<T extends PmsCashFlowForXirr>(active: T[]) {
  const source = (flow: T) => flow.sourceType?.toUpperCase() === "STATEMENT"
    || flow.sourceType?.toUpperCase() === "IMPORT"
    || /\[from statement dated \d{4}-\d{2}-\d{2}:/i.test(flow.description || "") ? "STATEMENT"
      : flow.sourceType?.toUpperCase() === "MANUAL" ? "MANUAL" : "UNKNOWN";
  const sameScope = (a: T, b: T) => {
    if (a.pmsLedger === false || b.pmsLedger === false) return false;
    if (a.tenantId && b.tenantId && a.tenantId !== b.tenantId) return false;
    if (a.entityId && b.entityId && a.entityId !== b.entityId) return false;
    if ((a.currency || "INR").toUpperCase() !== (b.currency || "INR").toUpperCase()) return false;
    // Legacy manual-corpus rows used name-only keys. The same persisted
    // portfolio, tenant, owner and currency is stronger than that stale label.
    if (a.portfolioId && a.portfolioId === b.portfolioId && (
      !a.fundGroupKey || !b.fundGroupKey
      || a.fundGroupKey.split("::")[0] === b.fundGroupKey.split("::")[0])) return true;
    if (a.fundGroupKey && b.fundGroupKey) return a.fundGroupKey === b.fundGroupKey;
    return !a.portfolioId || !b.portfolioId || a.portfolioId === b.portfolioId;
  };
  const manuals = active.filter(flow => source(flow) === "MANUAL" && CONTRIBUTION_TYPES.has(flow.type));
  const statements = active.filter(flow => source(flow) === "STATEMENT" && CONTRIBUTION_TYPES.has(flow.type));
  const possible = new Map<T, T[]>();
  const reverse = new Map<T, T[]>();
  for (const statement of statements) {
    const matches = manuals.filter(manual => {
      const a = isoDate(manual.date), b = isoDate(statement.date);
      const leftRef = pmsContributionReference(manual), rightRef = pmsContributionReference(statement);
      return a && b && sameScope(manual, statement)
        && Number(manual.amount) > 0 && Number(statement.amount) > 0
        && Math.round(Number(manual.amount) * 100) === Math.round(Number(statement.amount) * 100)
        && Math.abs(a.getTime() - b.getTime()) <= 3 * 86_400_000
        && (!leftRef || !rightRef || leftRef === rightRef);
    });
    possible.set(statement, matches);
    for (const manual of matches) reverse.set(manual, [...(reverse.get(manual) || []), statement]);
  }
  const duplicates = new Map<T, T>();
  const ambiguous = new Set<T>();
  for (const [statement, matches] of possible) {
    if (matches.length === 1 && reverse.get(matches[0])?.length === 1) duplicates.set(statement, matches[0]);
    else if (matches.length) { ambiguous.add(statement); matches.forEach(manual => ambiguous.add(manual)); }
  }
  const flows = active.filter(flow => !duplicates.has(flow)).map(flow => {
    const linked = [...duplicates].filter(([, manual]) => manual === flow).map(([statement]) => ({
      id: statement.id, date: statement.date, type: statement.type, amount: statement.amount, description: statement.description,
    }));
    if (!linked.length && !ambiguous.has(flow)) return flow;
    return { ...flow,
      duplicateStatementFlows: [...(flow.duplicateStatementFlows || []), ...linked],
      ...(ambiguous.has(flow) ? { deduplicationIssue: "More than one manual or statement contribution matches the same amount within three days. Review the transfer references before calculating PMS performance." } : {}),
    };
  });
  return { flows, duplicates, ambiguous };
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
  /** Opt-in for a single Alternatives holding; read-time evidence, never a persisted transaction. */
  openingPurchase?: { date: string | null; amount: number | null } | null;
  scope?: CashFlowScope;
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
  // Ledger totals have no valuation cutoff. Keep the existing totals below
  // cutoff-bound: changing their meaning would corrupt gain/XIRR consumers.
  let recordedTotalInvested = 0;
  let recordedTotalReturned = 0;
  let afterValuationInvested = 0;
  let afterValuationReturned = 0;

  const activeFlows = activeCashFlows(input.flows);
  const linkageIssue = activeFlows.map(flow => cashFlowScopeIssue(flow, input.scope)).find(Boolean) || null;
  const purchaseDate = isoDate(input.openingPurchase?.date);
  const purchaseAmount = input.openingPurchase?.amount;
  // A later contribution or a capital withdrawal makes snapshot cost an
  // ambiguous opening basis. Never add it on top of an investment ledger.
  const hasAmbiguousHistory = activeFlows.some(flow =>
    CONTRIBUTION_TYPES.has(flow.type)
    || ["WITHDRAWAL", "CAPITAL_DISTRIBUTION", "PRINCIPAL_REPAYMENT"].includes(flow.type)
    || (!!purchaseDate && !!isoDate(flow.date) && isoDate(flow.date)!.getTime() < purchaseDate.getTime()))
    || input.flows.some(flow => flow.entryKind === "REVERSAL"
      && input.flows.some(parent => parent.id === flow.supersedesId && CONTRIBUTION_TYPES.has(parent.type)));
  const openingPurchaseUsed = purchaseDate && terminalDate && purchaseDate < terminalDate
    && purchaseAmount != null && Number.isFinite(purchaseAmount) && purchaseAmount > 0
    && !hasAmbiguousHistory
    ? { date: input.openingPurchase!.date!, amount: purchaseAmount }
    : null;
  if (openingPurchaseUsed) {
    preTaxCashFlows.push({ date: purchaseDate!, amount: -openingPurchaseUsed.amount });
    postTaxCashFlows.push({ date: purchaseDate!, amount: -openingPurchaseUsed.amount });
    totalInvested += openingPurchaseUsed.amount;
  }
  for (const flow of activeFlows) {
    if (cashFlowScopeIssue(flow, input.scope)) {
      invalidFlowCount++;
      continue;
    }
    const date = isoDate(flow.date);
    const amount = Number(flow.amount);
    if (!date || !Number.isFinite(amount) || amount <= 0) {
      invalidFlowCount++;
      continue;
    }
    if (CONTRIBUTION_TYPES.has(flow.type)) recordedTotalInvested += amount;
    if (RETURN_TYPES.has(flow.type)) recordedTotalReturned += amount;
    if (terminalDateMs > 0 && date.getTime() > terminalDateMs) {
      afterValuationFlowCount++;
      if (CONTRIBUTION_TYPES.has(flow.type)) afterValuationInvested += amount;
      if (RETURN_TYPES.has(flow.type)) afterValuationReturned += amount;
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
  const missingOpeningInvestment = !openingPurchaseUsed && !!expectedOpeningDate && !activeFlows.some(flow => {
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
    linkageIssue,
    openingPurchaseUsed,
    calculationBasis: openingPurchaseUsed
      ? `Saved holding purchase value (${openingPurchaseUsed.amount}) dated ${openingPurchaseUsed.date}, plus recorded cash flows through ${input.terminalDate}. Assumes one opening investment and no unrecorded intervening flows. The purchase is used once for calculation only; no ledger entry was created.`
      : null,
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
    recordedTotalInvested,
    recordedTotalReturned,
    afterValuationInvested,
    afterValuationReturned,
    totalGrossReturned,
    totalTaxPaid,
    netInvested: totalInvested - totalReturned,
    absoluteGain: !linkageIssue && totalInvested > 0 ? currentValue + totalGrossReturned - totalInvested : null,
    postTaxAbsoluteGain:
      !linkageIssue && totalInvested > 0 ? currentValue + totalReturned - totalInvested - explicitTaxPaid : null,
    activeFlowCount: activeFlows.length,
    includedFlowCount: includedFlowCount + Number(!!openingPurchaseUsed),
    afterValuationFlowCount,
    invalidFlowCount,
    missingOpeningInvestment,
  };
}
import { assetDateToIso } from "@shared/asset-date";
import { activeCashFlows, calculatePmsXirrComparison, selectReportedPmsXirrPct, type PmsCashFlowForXirr } from "./pms-cash-flow-xirr";
import type { PmsXirrEvidence } from "@shared/pms-xirr-review";
import { pmsStatementValuationDate } from "./pms-statement-date";

/** Reuse the same deterministic calculator at each saved statement boundary. */
export function buildPmsXirrReview(input: Parameters<typeof calculatePmsStatementPerformance>[0]): PmsXirrEvidence[] {
  const dates = Array.from(new Set(input.entries
    .filter(e => ["PMS Statement", "Wealth Register Report"].includes(e.latest.sourceName))
    .map(e => pmsStatementValuationDate(e.latest, input.reportingFundName).date).filter((date): date is string => !!date))).sort().reverse();
  return dates.map(date => {
    const result = calculatePmsStatementPerformance({ ...input, closingDate: date });
    return { date, snapshotId: result.terminalSnapshotId, calculationStatus: result.calculationStatus,
      calculatedXirrPct: result.calculatedPostTaxXirr == null ? null : result.calculatedPostTaxXirr * 100,
      calculationCurrency: result.calculationCurrency, calculationAsOfDate: result.asOfDate,
      unavailableReason: result.unavailableReason, xirrCashFlows: result.xirrCashFlows || [],
      currentValue: result.currentValue, includedFlowCount: result.includedFlowCount,
      afterValuationFlowCount: result.afterValuationFlowCount,
      sourceStatementDate: result.sourceStatementDate, valuationDateAssumption: result.valuationDateAssumption,
      calculationWarnings: result.calculationWarnings,
      missingExtractedFlows: result.missingExtractedFlows, unreadableFlowRows: result.unreadableFlowRows,
      invalidFlowCount: result.invalidFlowCount, missingOpeningInvestment: result.missingOpeningInvestment };
  });
}

const key = (flow: { date: string; type: string; amount: number }) => `${flow.date}:${flow.type === "CONTRIBUTION" ? "INVESTMENT" : flow.type}:${Number(flow.amount).toFixed(2)}`;
/** Read-time join: historical dated money movements + newest independent valuation.
 * Never create a cash flow from snapshot purchase cost or market value.
 */
export function calculatePmsStatementPerformance(input: {
  entries: Array<{ latest: any; holdings: any[] }>;
  flows: PmsCashFlowForXirr[];
  purchaseDate?: string | null;
  currency: string;
  closingDate?: string;
  /** Opt in to the user-approved PMS report-month convention. */
  reportingFundName?: string;
  entityId?: string | null;
}) {
  const dating = (entry: { latest: any }) => pmsStatementValuationDate(entry.latest, input.reportingFundName);
  const ordered = [...input.entries].sort((a, b) =>
    (dating(b).date || "").localeCompare(dating(a).date || "")
    || (assetDateToIso(b.latest.asOfDate) || "").localeCompare(assetDateToIso(a.latest.asOfDate) || "")
    || new Date(b.latest.createdAt || 0).getTime() - new Date(a.latest.createdAt || 0).getTime());
  const terminal = ordered.find(entry => ["PMS Statement", "Wealth Register Report"].includes(entry.latest.sourceName)
    && (!input.closingDate || dating(entry).date === input.closingDate));
  const terminalDating = terminal ? dating(terminal) : { date: null, sourceDate: null, assumption: null };
  const terminalDate = terminalDating.date;
  const value = terminal?.latest.totalValue;
  const active = activeCashFlows(input.flows, true);
  const byId = new Map(input.flows.filter(flow => flow.id).map(flow => [flow.id!, flow]));
  function matchingActive(flow: any) {
    const originals = new Set(input.flows.filter(row => key(row) === key(flow)).map(row => row.id).filter(Boolean));
    return active.filter(row => {
      if (key(row) === key(flow)) return true;
      if (row.duplicateStatementFlows?.some(statement => key(statement) === key(flow))) return true;
      let id = row.supersedesId;
      const seen = new Set<string>();
      while (id && !seen.has(id)) {
        if (originals.has(id)) return true;
        seen.add(id); id = byId.get(id)?.supersedesId;
      }
      return false;
    });
  }
  let missingExtractedFlows = 0;
  const droppedByDate = new Map<string, number>();
  const expectedFlows = new Map<string, { flow: any; count: number }>();
  const reviewedDates = new Set<string>();
  let explicitOpening: string | null = null;
  for (const entry of ordered) {
    const date = assetDateToIso(entry.latest.asOfDate);
    // A later statement may document an earlier missing contribution. Keep that
    // evidence, but include only money movements through the chosen terminal.
    if (!date || !terminalDate) continue;
    const evidence = entry.holdings.map(row => row.rawRowJson?.capitalEvidence?.cashFlowEvidence)
      .find(proof => proof && (proof.flows?.length || proof.droppedRows));
    if (!evidence || reviewedDates.has(date)) continue;
    // ordered is newest-first; a complete corrected report for this date
    // replaces an older partial extraction rather than inheriting its gaps.
    reviewedDates.add(date);
    droppedByDate.set(date, evidence.droppedRows || 0);
    // Statements can repeat the full history. Retain the highest multiplicity
    // for each exact economic row, not a sum across documents or a mere Set.
    const inThisStatement = new Map<string, { flow: any; count: number }>();
    for (const flow of evidence.flows || []) {
      if (flow.date > terminalDate) continue;
      const id = key(flow);
      const previous = inThisStatement.get(id);
      inThisStatement.set(id, { flow, count: (previous?.count || 0) + 1 });
    }
    for (const [id, candidate] of inThisStatement) {
      if (candidate.count > (expectedFlows.get(id)?.count || 0)) expectedFlows.set(id, candidate);
    }
  }
  const unreadableFlowRows = Array.from(droppedByDate.values()).reduce((sum, count) => sum + count, 0);
  for (const { flow, count } of expectedFlows.values()) {
    const retained = matchingActive(flow);
    missingExtractedFlows += Math.max(0, count - retained.length);
    if (flow.type === "INVESTMENT" && /\binitial\b|\bopening\b/i.test(flow.description || "")) {
      const date = retained.find(row => row.type === "INVESTMENT")?.date || flow.date;
      if (!explicitOpening || date < explicitOpening) explicitOpening = date;
    }
  }
  const reportedHoldings = (holdings: any[]) => holdings.map(row => ({ ...row, irr: row.irr ?? row.rawRowJson?.irr ?? null }));
  const reported = terminal ? selectReportedPmsXirrPct(null, reportedHoldings(terminal.holdings)) : { valuePct: null, source: null };
  const latestReported = ordered.filter(entry => ["PMS Statement", "Wealth Register Report"].includes(entry.latest.sourceName)).map(entry => {
    const explicit = selectReportedPmsXirrPct(null, reportedHoldings(entry.holdings));
    return { date: assetDateToIso(entry.latest.asOfDate), valuePct: explicit.valuePct ?? entry.latest.rSI ?? null,
      label: explicit.valuePct != null ? "Statement XIRR" : "Statement since-inception return" };
  }).find(row => row.valuePct != null) ?? null;
  const expectedOpeningDate = explicitOpening || assetDateToIso(input.purchaseDate);
  const firstContributionDate = active.filter(flow => ["INVESTMENT", "CONTRIBUTION"].includes(flow.type)
    && Number(flow.amount) > 0 && assetDateToIso(flow.date))
    .map(flow => assetDateToIso(flow.date)!).sort()[0];
  let comparison = calculatePmsXirrComparison({
    scope: { currency: input.currency, entityId: input.entityId },
    flows: active, currentValue: value == null ? NaN : Number(value), terminalDate,
    reportedXirrPct: reported.valuePct, expectedOpeningDate,
    includeCashFlows: true,
  });
  const blocked = missingExtractedFlows > 0 || unreadableFlowRows > 0;
  const calculationWarnings: string[] = [];
  const duplicateStatementFlows = active.flatMap(flow =>
    (flow.duplicateStatementFlows || []).map(statement => ({ ...statement, manualDate: flow.date, manualId: flow.id })));
  if (duplicateStatementFlows.length) calculationWarnings.push(
    `${duplicateStatementFlows.length} statement contribution(s) already recorded manually were counted once. Exact amounts matched within three calendar days; actual manual transfer dates and original statement evidence were retained.`);
  // A small date mismatch is not missing money. Keep actual ledger dates and
  // assess its effect rather than silently repairing history or bypassing gaps.
  const openingGapDays = firstContributionDate && expectedOpeningDate
    ? (Date.parse(firstContributionDate) - Date.parse(expectedOpeningDate)) / 86_400_000 : NaN;
  if (!blocked && comparison.missingOpeningInvestment && openingGapDays > 0 && openingGapDays <= 3) {
    const actual = calculatePmsXirrComparison({
      scope: { currency: input.currency, entityId: input.entityId },
      flows: active, currentValue: value == null ? NaN : Number(value), terminalDate,
      reportedXirrPct: reported.valuePct, expectedOpeningDate: firstContributionDate, includeCashFlows: true,
    });
    const alternate = calculatePmsXirrComparison({
      scope: { currency: input.currency, entityId: input.entityId },
      flows: active.map(flow => ["INVESTMENT", "CONTRIBUTION"].includes(flow.type) && flow.date === firstContributionDate
        ? { ...flow, date: expectedOpeningDate! } : flow),
      currentValue: value == null ? NaN : Number(value), terminalDate,
      expectedOpeningDate, includeCashFlows: true,
    });
    const impact = actual.calculatedPostTaxXirr != null && alternate.calculatedPostTaxXirr != null
      ? Math.abs(actual.calculatedPostTaxXirr - alternate.calculatedPostTaxXirr) * 100 : Infinity;
    if (impact <= 0.05) {
      comparison = actual;
      calculationWarnings.push(`Minor opening-date discrepancy: inception is ${expectedOpeningDate}; the first recorded contribution is ${firstContributionDate} (${openingGapDays} day${openingGapDays === 1 ? "" : "s"} later). XIRR uses the recorded contribution date. Using the inception date instead changes XIRR by ${impact.toFixed(4)} percentage points (limit: 0.05). No saved dates or amounts were changed.`);
    }
  }
  const calculated = blocked ? null : comparison.calculatedPostTaxXirr;
  return {
    ...comparison,
    duplicateStatementFlows,
    capitalReconciliation: {
      contributedCapital: comparison.totalInvested,
      returnedCapital: comparison.totalReturned,
      netCashCapital: comparison.netInvested,
      sourceSnapshotCost: terminal?.holdings.reduce((sum, holding) =>
        sum + Number(holding.pmsLedgerCapital?.sourcePurchaseValue ?? holding.purchaseValue ?? 0), 0) ?? null,
    },
    calculatedXirr: blocked ? null : comparison.calculatedXirr,
    calculatedPostTaxXirr: calculated,
    xirrCashFlows: blocked ? [] : comparison.xirrCashFlows,
    variancePercentagePoints: blocked ? null : comparison.variancePercentagePoints,
    calculationStatus: calculated == null ? "incomplete" : "ok",
    unavailableReason: comparison.linkageIssue || (unreadableFlowRows ? "A historical statement contains unreadable cash-flow rows. Re-import its complete original to reconcile the history."
      : missingExtractedFlows ? `${missingExtractedFlows} dated cash-flow rows extracted from earlier statements are missing from the active ledger. Include them or reconcile their corrections.`
      : comparison.missingOpeningInvestment ? firstContributionDate && expectedOpeningDate
        ? `Opening investment date conflict: saved inception is ${expectedOpeningDate}, but the first recorded contribution is ${firstContributionDate}. Confirm the opening investment date; neither date has been changed.`
        : "The dated opening investment is missing from the recorded history."
      : comparison.invalidFlowCount ? "Correct invalid cash-flow entries before calculating XIRR."
      : calculated == null ? "Complete dated investment history and a valid statement closing valuation are required." : null),
    calculationWarnings,
    calculationBasis: ["All recorded dated cash flows for this fund, owner and currency through the terminal statement, plus its closing value once. Earlier closing values are not cash flows. Unrecorded activity would change this result.", terminalDating.assumption, ...calculationWarnings].filter(Boolean).join(" "),
    sourceStatementDate: terminalDating.sourceDate, valuationDateAssumption: terminalDating.assumption,
    terminalSnapshotId: terminal?.latest.id || null,
    currentValue: value ?? null, asOfDate: terminalDate, reportedAsOfDate: reported.valuePct != null ? terminalDating.sourceDate : null,
    reportedXirrSource: reported.source, latestReported, calculationCurrency: input.currency,
    missingExtractedFlows, unreadableFlowRows, rateUnit: "fraction",
    totalWithdrawn: comparison.totalReturned, realAbsoluteGain: comparison.postTaxAbsoluteGain,
    statedIRR: blocked ? null : comparison.calculatedXirr, realIRR: calculated, flowCount: input.flows.length,
  };
}
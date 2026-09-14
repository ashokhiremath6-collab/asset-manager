import { assetDateToIso } from "@shared/asset-date";
import { activeCashFlows, calculatePmsXirrComparison, selectReportedPmsXirrPct, type PmsCashFlowForXirr } from "./pms-cash-flow-xirr";
import type { PmsXirrEvidence } from "@shared/pms-xirr-review";

/** Reuse the same deterministic calculator at each saved statement boundary. */
export function buildPmsXirrReview(input: Parameters<typeof calculatePmsStatementPerformance>[0]): PmsXirrEvidence[] {
  const dates = Array.from(new Set(input.entries
    .filter(e => ["PMS Statement", "Wealth Register Report"].includes(e.latest.sourceName))
    .map(e => assetDateToIso(e.latest.asOfDate)).filter((date): date is string => !!date))).sort().reverse();
  return dates.map(date => {
    const result = calculatePmsStatementPerformance({ ...input, closingDate: date });
    return { date, calculationStatus: result.calculationStatus,
      calculationCurrency: result.calculationCurrency, calculationAsOfDate: result.asOfDate,
      unavailableReason: result.unavailableReason, xirrCashFlows: result.xirrCashFlows || [],
      currentValue: result.currentValue, includedFlowCount: result.includedFlowCount,
      afterValuationFlowCount: result.afterValuationFlowCount,
      missingExtractedFlows: result.missingExtractedFlows, unreadableFlowRows: result.unreadableFlowRows,
      invalidFlowCount: result.invalidFlowCount, missingOpeningInvestment: result.missingOpeningInvestment };
  });
}

const key = (flow: { date: string; type: string; amount: number }) => `${flow.date}:${flow.type}:${Number(flow.amount).toFixed(2)}`;
/** Read-time join: historical dated money movements + newest independent valuation.
 * Never create a cash flow from snapshot purchase cost or market value.
 */
export function calculatePmsStatementPerformance(input: {
  entries: Array<{ latest: any; holdings: any[] }>;
  flows: PmsCashFlowForXirr[];
  purchaseDate?: string | null;
  currency: string;
  closingDate?: string;
}) {
  const ordered = [...input.entries].sort((a, b) =>
    (assetDateToIso(b.latest.asOfDate) || "").localeCompare(assetDateToIso(a.latest.asOfDate) || "")
    || new Date(b.latest.createdAt || 0).getTime() - new Date(a.latest.createdAt || 0).getTime());
  const terminal = ordered.find(entry => ["PMS Statement", "Wealth Register Report"].includes(entry.latest.sourceName)
    && (!input.closingDate || assetDateToIso(entry.latest.asOfDate) === input.closingDate));
  const terminalDate = assetDateToIso(terminal?.latest.asOfDate);
  const value = terminal?.latest.totalValue;
  const active = activeCashFlows(input.flows);
  const activeKeys = new Map(active.map(flow => [key(flow), flow]));
  const byId = new Map(input.flows.filter(flow => flow.id).map(flow => [flow.id!, flow]));
  function covered(flow: any) {
    if (activeKeys.has(key(flow))) return activeKeys.get(key(flow));
    const originals = new Set(input.flows.filter(row => key(row) === key(flow)).map(row => row.id).filter(Boolean));
    return active.find(row => {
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
  let unreadableFlowRows = 0;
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
    reviewedDates.add(date);
    unreadableFlowRows += evidence.droppedRows || 0;
    for (const flow of evidence.flows || []) {
      if (flow.date > terminalDate) continue;
      const retained = covered(flow);
      if (!retained) missingExtractedFlows++;
      if (flow.type === "INVESTMENT" && /\binitial\b|\bopening\b/i.test(flow.description || "")) {
        const date = retained?.type === "INVESTMENT" ? retained.date : flow.date;
        if (!explicitOpening || date < explicitOpening) explicitOpening = date;
      }
    }
  }
  const reportedHoldings = (holdings: any[]) => holdings.map(row => ({ ...row, irr: row.irr ?? row.rawRowJson?.irr ?? null }));
  const reported = terminal ? selectReportedPmsXirrPct(null, reportedHoldings(terminal.holdings)) : { valuePct: null, source: null };
  const latestReported = ordered.filter(entry => ["PMS Statement", "Wealth Register Report"].includes(entry.latest.sourceName)).map(entry => {
    const explicit = selectReportedPmsXirrPct(null, reportedHoldings(entry.holdings));
    return { date: assetDateToIso(entry.latest.asOfDate), valuePct: explicit.valuePct ?? entry.latest.rSI ?? null,
      label: explicit.valuePct != null ? "Statement XIRR" : "Statement since-inception return" };
  }).find(row => row.valuePct != null) ?? null;
  const comparison = calculatePmsXirrComparison({
    flows: input.flows, currentValue: value == null ? NaN : Number(value), terminalDate,
    reportedXirrPct: reported.valuePct, expectedOpeningDate: explicitOpening || assetDateToIso(input.purchaseDate),
    includeCashFlows: true,
  });
  const blocked = missingExtractedFlows > 0 || unreadableFlowRows > 0;
  const calculated = blocked ? null : comparison.calculatedPostTaxXirr;
  return {
    ...comparison,
    calculatedXirr: blocked ? null : comparison.calculatedXirr,
    calculatedPostTaxXirr: calculated,
    xirrCashFlows: blocked ? [] : comparison.xirrCashFlows,
    variancePercentagePoints: blocked ? null : comparison.variancePercentagePoints,
    calculationStatus: calculated == null ? "incomplete" : "ok",
    unavailableReason: unreadableFlowRows ? "A historical statement contains unreadable cash-flow rows. Re-import its complete original to reconcile the history."
      : missingExtractedFlows ? `${missingExtractedFlows} dated cash-flow rows extracted from earlier statements are missing from the active ledger. Include them or reconcile their corrections.`
      : comparison.missingOpeningInvestment ? "The dated opening investment is missing from the recorded history."
      : comparison.invalidFlowCount ? "Correct invalid cash-flow entries before calculating XIRR."
      : calculated == null ? "Complete dated investment history and a valid statement closing valuation are required." : null,
    calculationBasis: "All recorded dated cash flows for this fund, owner and currency through the terminal statement, plus its closing value once. Earlier closing values are not cash flows. Unrecorded activity would change this result.",
    currentValue: value ?? null, asOfDate: terminalDate, reportedAsOfDate: reported.valuePct != null ? terminalDate : null,
    reportedXirrSource: reported.source, latestReported, calculationCurrency: input.currency,
    missingExtractedFlows, unreadableFlowRows, rateUnit: "fraction",
    totalWithdrawn: comparison.totalReturned, realAbsoluteGain: comparison.postTaxAbsoluteGain,
    statedIRR: blocked ? null : comparison.calculatedXirr, realIRR: calculated, flowCount: input.flows.length,
  };
}
import { calculateCombinedPmsXirr } from "./pms-xirr";

export interface PmsXirrEvidence {
  date: string;
  snapshotId?: string | null;
  sourceStatementDate?: string | null;
  valuationDateAssumption?: string | null;
  calculationWarnings?: string[];
  calculationStatus: string;
  calculatedXirrPct?: number | null;
  calculationCurrency: string;
  calculationAsOfDate: string | null;
  unavailableReason: string | null;
  xirrCashFlows: Array<{ date: string; amount: number }>;
  currentValue: number | null;
  includedFlowCount: number;
  afterValuationFlowCount: number;
  missingExtractedFlows: number;
  unreadableFlowRows: number;
  invalidFlowCount: number;
  missingOpeningInvestment: boolean;
}
export interface PmsReviewRow {
  id: string; name: string; entityName: string | null;
  xirrReview?: PmsXirrEvidence[];
}

export function reviewPmsXirr(rows: PmsReviewRow[], requestedDate?: string) {
  const dates = Array.from(new Set(rows.flatMap(row => (row.xirrReview || []).map(e => e.date)))).sort().reverse();
  const commonDates = dates.filter(date => rows.every(row => row.xirrReview?.some(e => e.date === date)));
  const date = requestedDate || null;
  const positions = rows.map(row => {
    const latestEvidence = [...(row.xirrReview || [])].sort((a, b) => b.date.localeCompare(a.date))[0];
    const evidence = requestedDate ? row.xirrReview?.find(e => e.date === date) : latestEvidence;
    const gaps: string[] = [];
    if (!evidence) {
      gaps.push(date ? `No saved statement valuation on ${date}.` : "No saved statement valuation.");
      if (latestEvidence?.unavailableReason) gaps.push(`Latest available review (${latestEvidence.date}): ${latestEvidence.unavailableReason}`);
    }
    else {
      if (evidence.missingOpeningInvestment) gaps.push("Dated opening investment is missing.");
      if (evidence.missingExtractedFlows) gaps.push(`${evidence.missingExtractedFlows} statement cash-flow rows are missing from the active ledger.`);
      if (evidence.unreadableFlowRows) gaps.push(`${evidence.unreadableFlowRows} statement cash-flow rows are unreadable.`);
      if (evidence.invalidFlowCount) gaps.push(`${evidence.invalidFlowCount} cash-flow rows need correction.`);
      if (evidence.calculationStatus !== "ok" && !gaps.length) gaps.push(evidence.unavailableReason || "Complete dated investment history is required.");
    }
    return { ...row, evidence, latestEvidence, gaps };
  });
  const combined = calculateCombinedPmsXirr(positions.map(p => p.evidence || {}));
  return { date, dates, commonDates, positions, ...combined };
}
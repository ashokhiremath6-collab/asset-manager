type DbsStatementTotals = {
  reportingTotal?: unknown;
  groups?: Array<{ reportingTotal?: unknown }>;
};

export function dbsStatementReportingTotalsMatch(result: DbsStatementTotals | null | undefined): boolean {
  const printedTotal = Number(result?.reportingTotal);
  const groups = result?.groups;
  if (!Number.isFinite(printedTotal) || !Array.isArray(groups) || groups.length === 0) return false;
  const sectionTotals = groups.map(group => Number(group.reportingTotal));
  return sectionTotals.every(Number.isFinite) &&
    Math.abs(sectionTotals.reduce((sum, amount) => sum + amount, 0) - printedTotal) <= 0.05;
}
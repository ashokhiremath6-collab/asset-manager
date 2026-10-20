import type { DashboardBridgeInput } from "../shared/dashboard-bridge";
import type { PeriodInvestmentRow } from "../shared/period-report";
import type { IiflHistoricalReport } from "./iifl-historical-report-parser";
import { strictManualLedgerIsoDate } from "./manual-asset-ledger";

type SavedReport = {
  id: string; tenantId: string; entityId: string; reportDate: string;
  report: IiflHistoricalReport;
};

/** Statement account positions are valuation evidence, never proof of cash-flow completeness. */
export function readIiflStatementPositions(saved: SavedReport[], tenantId: string, today: string,
  owners: Map<string, string>, from: string, to: string,
  matches: (id?: string | null, name?: string | null) => boolean) {
  const report: DashboardBridgeInput = {
    startDate: from, openingDate: from, endDate: to, investments: [],
    assetClasses: [], totals: [], excludedAssetClasses: [], warnings: [],
  };
  connectIiflPortfolioStatements(report, saved, tenantId, today, owners, matches);
  return report.investments.map(row => ({
    ...row,
    reasons: row.reasons.filter(reason => !reason.startsWith("Nearest saved IIFL monthly statements:")),
    statementAccount: true,
    contributions: 0, salesAndCapitalReturned: 0, netIncome: 0,
    grossIncome: null, withholdingTax: null, taxPayments: 0, currentValue: null,
  }));
}

/** Account-level statement totals avoid fuzzy links and double-counting held rows. */
export function connectIiflPortfolioStatements(
  report: DashboardBridgeInput, saved: SavedReport[], tenantId: string, today: string,
  owners: Map<string, string>,
  matches: (id?: string | null, name?: string | null) => boolean,
) {
  const eligible = saved.filter(row => row.tenantId === tenantId && owners.has(row.entityId) &&
    matches(row.entityId, owners.get(row.entityId)) && strictManualLedgerIsoDate(row.reportDate) &&
    row.reportDate <= today);
  const additions: PeriodInvestmentRow[] = [];
  for (const entityId of new Set(eligible.map(row => row.entityId))) {
    const statements = eligible.filter(row => row.entityId === entityId);
    const nearest = (date: string) => [...statements].sort((a, b) =>
      Math.abs(Date.parse(a.reportDate) - Date.parse(date)) -
      Math.abs(Date.parse(b.reportDate) - Date.parse(date)) ||
      a.reportDate.localeCompare(b.reportDate) || a.id.localeCompare(b.id))[0];
    const reasons: string[] = [];
    const boundary = (date: string) => {
      const selected = nearest(date);
      const data = selected.report;
      const amount = data.portfolioTotal;
      if (data.reportDate !== selected.reportDate || amount == null || !Number.isFinite(amount) ||
        amount < 0 || !Array.isArray(data.holdings) || !data.holdings.length ||
        data.holdings.some(row => row.marketValue == null || !Number.isFinite(row.marketValue)) ||
        statements.some(row => row.reportDate === selected.reportDate &&
          row.report.portfolioTotal !== amount)) {
        reasons.push(`IIFL monthly statement total is conflicting or does not reconcile for ${selected.reportDate}.`);
        return { value: null, date: selected.reportDate };
      }
      const residual = amount - data.holdings.reduce((sum, row) => sum + row.marketValue, 0);
      if (Math.abs(residual) > 0.02)
        reasons.push(`IIFL ${selected.reportDate}: uses the saved printed account total, including a ₹${residual.toFixed(2)} difference from extracted holding rows; no extra residual investment is added.`);
      return { value: amount, date: selected.reportDate };
    };
    const opening = boundary(report.openingDate), closing = boundary(report.endDate);
    const estimated = opening.date !== report.openingDate || closing.date !== report.endDate;
    if (estimated) reasons.push(`Nearest saved IIFL monthly statements: opening ${opening.date}, closing ${closing.date}; carried to selected boundaries for the black-box estimate.`);
    additions.push({
      key: `iifl-statement-account:${entityId}`, name: `IIFL monthly statement — ${owners.get(entityId)}`,
      assetClass: "IIFL", currency: "INR", entityId, entityName: owners.get(entityId)!,
      accountId: null, accountName: "IIFL monthly account statement",
      status: opening.value != null && closing.value != null ? "ok" : "unavailable",
      boundaryValuesIndependent: true, valuationEstimated: estimated,
      reasons, startValue: opening.value, endValue: closing.value,
      startValuationDate: opening.date, endValuationDate: closing.date,
      invested: 0, withdrawn: 0, gain: null, irrPct: null, flows: [],
    });
  }
  const replaced = new Set(additions.map(row => row.entityId));
  report.investments = report.investments.filter(row =>
    row.assetClass !== "IIFL" || !replaced.has(row.entityId));
  report.investments.push(...additions);
}

export async function loadIiflPortfolioStatements(
  tx: any, tenantId: string,
) {
  const { iiflHistoricalReports } = await import("../shared/schema");
  const { eq } = await import("drizzle-orm");
  return tx.select({
    id: iiflHistoricalReports.id, tenantId: iiflHistoricalReports.tenantId,
    entityId: iiflHistoricalReports.entityId, reportDate: iiflHistoricalReports.reportDate,
    report: iiflHistoricalReports.report,
  }).from(iiflHistoricalReports).where(eq(iiflHistoricalReports.tenantId, tenantId));
}

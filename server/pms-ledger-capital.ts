import { and, eq, inArray } from "drizzle-orm";
import { portfolios, snapshots, pmsCashFlows } from "@shared/schema";
import { assetDateToIso } from "@shared/asset-date";
import { activeCashFlows, buildPmsFundGroupKey, calculatePmsXirrComparison } from "./pms-cash-flow-xirr";
import { pmsStatementValuationDate } from "./pms-statement-date";

/** Batch read-time PMS cash-capital projection. Stored manager cost and
 * correction evidence remain untouched; actual dated transfers own capital.
 * All wealth readers already share the holding overlay boundary.
 */
export async function projectPmsLedgerCapital<T extends Record<string, any>>(tx: any, tenantId: string, rows: T[]): Promise<T[]> {
  const mandates = rows.filter(row => row.rawRowJson?.isPmsMandate && row.snapshotId);
  if (!mandates.length) return rows;
  const parents = await tx.select().from(portfolios).where(and(eq(portfolios.tenantId, tenantId), eq(portfolios.type, "PMS")));
  if (!parents.length) return rows;
  const dated = await tx.select().from(snapshots).where(and(
    inArray(snapshots.id, mandates.map(row => row.snapshotId)), inArray(snapshots.portfolioId, parents.map((p: any) => p.id)),
  ));
  const byPortfolio = new Map<string, any>(parents.map((p: any) => [p.id, p]));
  const bySnapshot = new Map<string, any>(dated.map((s: any) => [s.id, s]));
  const keys = new Set(dated.map((s: any) => buildPmsFundGroupKey(byPortfolio.get(s.portfolioId))));
  const groupParents = parents.filter((p: any) => keys.has(buildPmsFundGroupKey(p)));
  if (!groupParents.length) return rows;
  const ledger = await tx.select().from(pmsCashFlows).where(and(
    eq(pmsCashFlows.tenantId, tenantId), inArray(pmsCashFlows.portfolioId, groupParents.map((p: any) => p.id)),
  ));
  const byGroup = new Map<string, any[]>();
  for (const flow of ledger) {
    const parent = byPortfolio.get(flow.portfolioId);
    const key = buildPmsFundGroupKey(parent);
    const list = byGroup.get(key) || [];
    list.push({ ...flow, fundGroupKey: key });
    byGroup.set(key, list);
  }
  const effective = new Map([...byGroup].map(([key, flows]) => [key, activeCashFlows(flows, true)]));
  return rows.map(row => {
    const snapshot = bySnapshot.get(row.snapshotId);
    if (!row.rawRowJson?.isPmsMandate || !snapshot) return row;
    const parent = byPortfolio.get(snapshot.portfolioId);
    if (row.entityId && row.entityId !== parent.entityId) return row;
    const flows = effective.get(buildPmsFundGroupKey(parent)) || [];
    if (!flows.length) return row;
    const asOfDate = pmsStatementValuationDate(snapshot, parent.name).date;
    const calculation = calculatePmsXirrComparison({
      flows, currentValue: Number(row.currentValue), terminalDate: asOfDate,
      expectedOpeningDate: assetDateToIso(parent.purchaseDate || row.purchaseDate),
      scope: { currency: parent.currency || "INR", entityId: parent.entityId || null },
    });
    // Missing/contradictory dated evidence is never replaced by a guessed total.
    if (!asOfDate || calculation.invalidFlowCount || calculation.missingOpeningInvestment
      || calculation.linkageIssue || calculation.totalInvested <= 0) return row;
    const cashCapital = calculation.totalInvested - calculation.totalGrossReturned;
    return { ...row, purchaseValue: cashCapital, gainValue: calculation.absoluteGain,
      gainPct: cashCapital > 0 && calculation.absoluteGain != null ? calculation.absoluteGain / cashCapital * 100 : null,
      pmsLedgerCapital: { sourcePurchaseValue: row.pmsLedgerCapital?.sourcePurchaseValue ?? row.purchaseValue ?? null, asOfDate,
        contributedCapital: calculation.totalInvested, returnedCapital: calculation.totalGrossReturned,
        netCashCapital: cashCapital, basis: "DATED_CASH_LEDGER" },
    };
  });
}

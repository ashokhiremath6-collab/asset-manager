import { and, eq, sql } from "drizzle-orm";
import { portfolios, snapshots, equityHoldings } from "@shared/schema";
import { assetDateToIso } from "@shared/asset-date";
import { buildPmsFundGroupKey } from "./pms-cash-flow-xirr";
import { choosePmsInitialCapital } from "./pms-statement-semantics";
import { overlayHoldingRows } from "./holding-corrections";
import type { TenantDbTx } from "./tenantContext";

/** Same tenant + mandate + owner + currency; serialized with the snapshot save. */
export async function preservePmsInitialCapital(tx: TenantDbTx, tenantId: string,
  scope: { name: string; entityId?: string | null; currency?: string | null }, incoming: number | null) {
  const key = buildPmsFundGroupKey(scope);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${tenantId}:pms-initial:${key}`}, 0))`);
  const group = (await tx.select().from(portfolios).where(and(eq(portfolios.tenantId, tenantId), eq(portfolios.type, "PMS"))))
    .filter(p => buildPmsFundGroupKey(p) === key);
  const rows: any[] = [];
  for (const p of group) {
    const records = await tx.select({ holding: equityHoldings, date: snapshots.asOfDate, createdAt: snapshots.createdAt, sourceName: snapshots.sourceName })
      .from(equityHoldings).innerJoin(snapshots, eq(equityHoldings.snapshotId, snapshots.id))
      .where(eq(snapshots.portfolioId, p.id));
    const effective = await overlayHoldingRows(tx, tenantId, "equity_holding", records.map(r => r.holding));
    for (const record of records) {
      const holding = effective.find(h => h.id === record.holding.id)!;
      if ((holding.entityId || p.entityId || null) !== (scope.entityId || null)) continue;
      if (!(holding.rawRowJson as any)?.isPmsMandate) continue;
      rows.push({ ...holding, statementDate: assetDateToIso(record.date) || "", createdAt: record.createdAt, sourceName: record.sourceName });
    }
  }
  rows.sort((a, b) => a.statementDate.localeCompare(b.statementDate)
    || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  const confirmed = rows.filter(r => r.rawRowJson?.pmsCapital?.basis === "confirmed_initial")
    .map(r => r.rawRowJson.pmsCapital.initialInvestment)
    .filter(n => typeof n === "number" && Number.isFinite(n));
  // Legacy data is carried forward, never promoted to verified evidence.
  const legacy = rows.find(r => typeof r.purchaseValue === "number" && r.purchaseValue >= 0)?.purchaseValue ?? null;
  const initial = choosePmsInitialCapital(confirmed, legacy, incoming);
  // Initial capital is immutable, but explicit additional corpus is not.
  // Preserve separately recorded contributed capital rather than undoing a
  // legitimate top-up when the next holdings-only valuation arrives.
  const latestCapital = [...rows].reverse().find(row =>
    (row.sourceName === "Manual PMS corpus" || (row.rawRowJson?.pmsCapital?.basis === "confirmed_initial"
      && row.rawRowJson.pmsCapital.investedCapital != null))
    && typeof row.purchaseValue === "number" && row.purchaseValue >= 0);
  return { ...initial, investedCapital: latestCapital?.purchaseValue ?? initial.initialInvestment };
}
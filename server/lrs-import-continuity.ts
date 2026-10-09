import { and, eq } from "drizzle-orm";
import { equityHoldings, lrsEntryMetadata, portfolios, snapshots } from "@shared/schema";
import { overlayHoldingRows } from "./holding-corrections";
import { normalizeDbsAccountId, sameDbsSecurity } from "./dbs-statement-identifiers";
import { normalizeDateToIso } from "./xirr";

type Row = {
  holding: { id: string; entityId?: string | null; accountId?: string | null; currency?: string | null;
    isin?: string | null; purchaseDate?: string | null; rawRowJson?: any };
  portfolio: { entityId?: string | null; currency?: string | null };
  snapshotAsOfDate: string;
  metadata: Partial<typeof lrsEntryMetadata.$inferSelect> | null;
};

export async function loadLrsImportContinuity(tx: Parameters<typeof overlayHoldingRows>[0], tenantId: string) {
  const rows: Row[] = await tx.select({
    holding: equityHoldings, portfolio: portfolios, metadata: lrsEntryMetadata,
    snapshotAsOfDate: snapshots.asOfDate,
  }).from(equityHoldings)
    .innerJoin(snapshots, eq(snapshots.id, equityHoldings.snapshotId))
    .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId))
    .leftJoin(lrsEntryMetadata, and(eq(lrsEntryMetadata.holdingId, equityHoldings.id),
      eq(lrsEntryMetadata.tenantId, tenantId)))
    .where(and(eq(portfolios.tenantId, tenantId), eq(portfolios.type, "FOREIGN_STOCKS")));
  const corrected = await overlayHoldingRows(tx, tenantId, "equity_holding", rows.map(row => row.holding));
  const byId = new Map(corrected.map(row => [row.id, row]));
  return rows.map(row => ({ ...row, holding: byId.get(row.holding.id) || row.holding }));
}

const currency = (h: any, fallback?: string | null) =>
  String(h.rawRowJson?.nativeCurrency || h.rawRowJson?.investmentCurrency || h.currency || fallback || "").toUpperCase();
const identity = (h: any) => ({
  isin: h.isin || h.rawRowJson?.ISIN || h.rawRowJson?.isin,
  securityCode: h.securityCode || h.rawRowJson?.securityCode,
});

/** Links new evidence only. Existing holdings, corrections and metadata are never changed. */
export function selectLrsImportPredecessor(rows: Row[], incoming: any, owner: string, reportDate: string,
  nativeCurrency?: string) {
  const report = normalizeDateToIso(reportDate);
  const account = normalizeDbsAccountId(incoming.accountId);
  if (!report || !account) return { status: "unlinked" as const };
  const matches = rows.filter(row => {
    const date = normalizeDateToIso(row.snapshotAsOfDate);
    return !row.metadata?.deletedAt && !!date && date <= report
      && (row.holding.entityId || row.portfolio.entityId) === owner
      && normalizeDbsAccountId(row.holding.accountId) === account
      && currency(row.holding, row.portfolio.currency) === currency(incoming, nativeCurrency)
      && sameDbsSecurity(identity(row.holding), identity(incoming));
  }).sort((a, b) => normalizeDateToIso(b.snapshotAsOfDate)!.localeCompare(normalizeDateToIso(a.snapshotAsOfDate)!));
  if (!matches.length) return { status: "unlinked" as const };
  // Repeated reports for the same date extend the existing chain; their
  // already superseded ancestors are not competing current positions.
  const superseded = new Set(matches.map(row => row.holding.rawRowJson?.supersedesHoldingId).filter(Boolean));
  const heads = matches.filter(row => !superseded.has(row.holding.id));
  const latest = heads.length ? normalizeDateToIso(heads[0].snapshotAsOfDate) : null;
  const latestHeads = heads.filter(row => normalizeDateToIso(row.snapshotAsOfDate) === latest);
  if (latestHeads.length !== 1)
    return { status: "ambiguous" as const };
  const predecessor = latestHeads[0];
  const byId = new Map(matches.map(row => [row.holding.id, row]));
  const ordered: Row[] = [];
  const visited = new Set<string>();
  let ancestor: Row | undefined = predecessor;
  while (ancestor && !visited.has(ancestor.holding.id)) {
    visited.add(ancestor.holding.id);
    ordered.push(ancestor);
    ancestor = byId.get(ancestor.holding.rawRowJson?.supersedesHoldingId);
  }
  if (ancestor) return { status: "ambiguous" as const };
  ordered.push(...matches.filter(row => !visited.has(row.holding.id)));
  const metadata: Record<string, any> = {};
  for (const field of ["advisorId", "investmentType", "couponRate", "maturityDate", "notes"] as const) {
    const value = ordered.find(row => row.metadata?.[field] != null && row.metadata[field] !== "")?.metadata?.[field];
    if (value != null) metadata[field] = value;
  }
  return {
    status: "linked" as const, predecessorId: predecessor.holding.id,
    purchaseDate: ordered.find(row => !!row.holding.purchaseDate)?.holding.purchaseDate || null,
    metadata,
  };
}

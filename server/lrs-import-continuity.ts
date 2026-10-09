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
    return !row.metadata?.deletedAt && !!date && date < report
      && (row.holding.entityId || row.portfolio.entityId) === owner
      && normalizeDbsAccountId(row.holding.accountId) === account
      && currency(row.holding, row.portfolio.currency) === currency(incoming, nativeCurrency)
      && sameDbsSecurity(identity(row.holding), identity(incoming));
  }).sort((a, b) => normalizeDateToIso(b.snapshotAsOfDate)!.localeCompare(normalizeDateToIso(a.snapshotAsOfDate)!));
  if (!matches.length) return { status: "unlinked" as const };
  const latest = normalizeDateToIso(matches[0].snapshotAsOfDate);
  if (matches.filter(row => normalizeDateToIso(row.snapshotAsOfDate) === latest).length !== 1)
    return { status: "ambiguous" as const };
  const metadata: Record<string, any> = {};
  for (const field of ["advisorId", "investmentType", "couponRate", "maturityDate", "notes"] as const) {
    const value = matches.find(row => row.metadata?.[field] != null && row.metadata[field] !== "")?.metadata?.[field];
    if (value != null) metadata[field] = value;
  }
  return {
    status: "linked" as const, predecessorId: matches[0].holding.id,
    purchaseDate: matches.find(row => !!row.holding.purchaseDate)?.holding.purchaseDate || null,
    metadata,
  };
}

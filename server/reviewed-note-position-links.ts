import type { InvestmentPosition, LinkedTrade } from "./investment-position-links";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";

export type ReviewedPositionNote = {
  id: string; tenantId: string; portfolioId?: string | null; tradeDate: string;
  holdingApplicationStatus?: string | null; holdingApplicationJson?: Record<string, any> | null;
};
const clean = (v?: string | null) => (v || "").trim().toUpperCase();
const sourceIsin = (h: InvestmentPosition) => clean(h.isin ||
  (typeof (h.rawRowJson as any)?.ISIN === "string" ? (h.rawRowJson as any).ISIN : null));

/** Resolve fills from the application audit, not whichever holding exists today. */
export function projectReviewedNotePositionLinks<T extends LinkedTrade & { tradeDate?: string | null }>(
  tenantId: string, rows: T[], notes: ReviewedPositionNote[],
  sources: Array<InvestmentPosition & { snapshotId?: string | null }>,
): T[] {
  const byNote = new Map(notes.map(note => [note.id, note]));
  return rows.map(row => {
    if (row.appliedHoldingId || row.positionLinkBlocked || !row.contractNoteImportId) return row;
    const note = byNote.get(row.contractNoteImportId);
    if (!note || note.tenantId !== tenantId || note.holdingApplicationStatus !== "APPLIED"
      || note.portfolioId !== row.portfolioId || note.tradeDate !== row.tradeDate) return row;
    const audit = note.holdingApplicationJson?.sourceSnapshots;
    if (!Array.isArray(audit)) return row;
    const slices = audit.filter(s => s.portfolioId === row.portfolioId);
    if (!slices.length || !row.isin) return row;
    const ids = new Set(slices.flatMap(s => Array.isArray(s.sourceHoldingIds) ? s.sourceHoldingIds : []).filter(Boolean));
    const snapshots = new Set(slices.map(s => s.snapshotId).filter(Boolean));
    const matching = sources.filter(h => !isRemovedStockHolding(h as any) && h.portfolioId === row.portfolioId &&
      (h.entityId || null) === (row.entityId || null) && clean(h.currency) === clean(row.currency) &&
      sourceIsin(h) === clean(row.isin));
    const prior = matching.filter(h => ids.has(h.id));
    const candidates = prior.length ? prior : matching.filter(h => snapshots.has(h.snapshotId));
    if (candidates.length === 1) return { ...row, appliedHoldingId: candidates[0].id };
    return { ...row, positionLinkBlocked: true,
      positionLinkReason: "The reviewed contract note's original position could not be resolved uniquely." };
  });
}
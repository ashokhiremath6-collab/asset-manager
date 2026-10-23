import { findStockAssignments, normalizeStockIsin, type StoredStockAssignment } from "./stock-categories";
import type { InvestmentPosition, LinkedTrade } from "./investment-position-links";
import type { DirectEquityLedgerRow } from "./direct-equity-complete-history";
import { projectDemergerDisplayDates } from "./stock-demerger-history-links";
import { reviewedFifoDemerger } from "./reviewed-demerger-cost-basis";

type Position = InvestmentPosition & { quantity?: number | null };

/** User-confirmed default for the new Triveni company; explicit assignments win. */
export function demergerStockAssignments<T extends StoredStockAssignment>(
  tenantId: string, holding: Position, positions: Position[],
  trades: Array<LinkedTrade & Partial<Pick<DirectEquityLedgerRow, "tenantId" | "action" | "evidenceJson">>>,
  assignments: T[],
): T[] {
  const explicit = findStockAssignments(holding, assignments);
  if (explicit.length || normalizeStockIsin(holding.isin) !== "INE2WKE01011") return explicit;
  // Explicitly approved existing lots, including the independent 11,000-share
  // purchase. Read-time membership only: never recreate holdings or trades.
  const approvedLots: Record<string, [string, number]> = {
    "d4266bed-cc7d-45c1-9cee-951dcc1891a9": ["385d6231-c13c-476c-85b1-5e5035137e62", 20100],
    "ffc12711-43ce-430a-8c64-cb83511d014c": ["428bb4b2-6b7a-452f-96a8-8c97e8408888", 8300],
    "ccfa2203-d976-4960-a80c-e831672cc9d7": ["41a585fc-2489-4fd7-afce-f64342954ad2", 7533],
    "d71247ce-6a53-4a38-b51a-f318b3ef1a16": ["41a585fc-2489-4fd7-afce-f64342954ad2", 11000],
  };
  const approved = approvedLots[holding.id];
  if (approved && tenantId === reviewedFifoDemerger.tenantId &&
      holding.portfolioId === reviewedFifoDemerger.portfolioId &&
      holding.entityId === approved[0] && Number(holding.quantity) === approved[1] &&
      (holding.currency || "INR") === "INR") {
    const parentAllocation = holding.entityId === "385d6231-c13c-476c-85b1-5e5035137e62" ? 60300
      : holding.entityId === "428bb4b2-6b7a-452f-96a8-8c97e8408888" ? 24900 : 12600;
    const categories = assignments.filter(a => a.categoryName === "Stocks India 2" &&
      a.ownerKey === `id:${holding.entityId}` && Number(a.allocatedQuantity) === parentAllocation);
    const categoryIds = new Set(categories.map(a => a.categoryId));
    if (categoryIds.size === 1) return [{
      ...categories[0], securityId: holding.securityId || null,
      normalizedIsin: "INE2WKE01011", normalizedTicker: holding.ticker || null,
      allocatedQuantity: Number(holding.quantity),
    }];
  }
  const dated = projectDemergerDisplayDates(tenantId, [holding], trades)[0];
  if (!dated.demergerAllotmentDate) return [];
  const receipts = trades.filter(r => r.tenantId === tenantId && r.action === "MERGER_IN" &&
    r.appliedHoldingId === holding.id && !r.positionLinkBlocked &&
    r.evidenceJson?.merger?.actionType === "DEMERGER" &&
    r.evidenceJson?.demergerLeg !== "RETAINED");
  if (receipts.length !== 1) return [];
  const sourceId = receipts[0].evidenceJson?.merger?.sourceHoldingId;
  const sources = positions.filter(p => p.id === sourceId && p.portfolioId === holding.portfolioId &&
    p.entityId === holding.entityId && (p.currency || "INR") === (holding.currency || "INR"));
  if (sources.length !== 1) return [];
  const original = findStockAssignments(sources[0], assignments);
  if (original.length !== 1 || original[0].categoryName !== "Stocks India 2" ||
    !original[0].ownerKey ||
    original[0].allocatedQuantity != null &&
    Math.abs(original[0].allocatedQuantity - Number(sources[0].quantity)) > 1e-6) return [];
  return [{ ...original[0], securityId: holding.securityId || null,
    normalizedIsin: "INE2WKE01011", normalizedTicker: holding.ticker || null,
    allocatedQuantity: Number(holding.quantity) }];
}

import { findStockAssignments, normalizeStockIsin, type StoredStockAssignment } from "./stock-categories";
import type { InvestmentPosition, LinkedTrade } from "./investment-position-links";
import type { DirectEquityLedgerRow } from "./direct-equity-complete-history";
import { projectDemergerDisplayDates } from "./stock-demerger-history-links";

type Position = InvestmentPosition & { quantity?: number | null };

/** User-confirmed default for the new Triveni company; explicit assignments win. */
export function demergerStockAssignments<T extends StoredStockAssignment>(
  tenantId: string, holding: Position, positions: Position[],
  trades: Array<LinkedTrade & Partial<Pick<DirectEquityLedgerRow, "tenantId" | "action" | "evidenceJson">>>,
  assignments: T[],
): T[] {
  const explicit = findStockAssignments(holding, assignments);
  if (explicit.length || normalizeStockIsin(holding.isin) !== "INE2WKE01011") return explicit;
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

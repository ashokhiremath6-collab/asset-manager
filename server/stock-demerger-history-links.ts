import { and, eq, inArray } from "drizzle-orm";
import { holdingCorrections } from "@shared/schema";
import { assetDateToIso } from "@shared/asset-date";
import type { InvestmentPosition, LinkedTrade } from "./investment-position-links";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";

type Leg = LinkedTrade & {
  id: string; tenantId?: string; action?: string; linkedEventId?: string | null; evidenceJson?: any;
};
type Checkpoint = {
  tenantId: string; holdingId: string; beforeValues: any; afterValues: any;
};
const currency = (value?: string | null) => (value || "INR").toUpperCase();

/**
 * The reviewed Triveni demerger outlived its fully exited predecessor row.
 * Recover only that predecessor's curated identity, never a financial entry.
 */
export function projectTriveniPredecessorIdentity(
  current: InvestmentPosition[], sources: InvestmentPosition[], trades: LinkedTrade[],
): InvestmentPosition[] {
  const active = selectCurrentLedgerVersions(trades as Leg[]);
  const normalized = (value?: string | null) => (value || "").trim().toUpperCase();
  const sameScope = (a: InvestmentPosition | LinkedTrade, b: InvestmentPosition | LinkedTrade) =>
    a.portfolioId === b.portfolioId && a.entityId === b.entityId && currency(a.currency) === currency(b.currency);
  const names = new Set(["TRIVENI ENGINEERING & INDUSTRIES LTD.", "TRIVENI ENGINEERING AND INDUSTRIES"]);
  const events = active.filter(row => row.action === "MERGER_OUT" && row.linkedEventId &&
    !row.positionLinkBlocked && row.evidenceJson?.merger?.actionType === "DEMERGER" &&
    row.evidenceJson.merger.newIsin === "INE2WKE01011");
  return sources.map(source => {
    if (source.isin || !names.has(normalized(source.companyName)) ||
      normalized(source.ticker) && !["TRIVENI", "TRIVENI.NS"].includes(normalized(source.ticker))) return source;
    const matches = events.filter(out => {
      const root = sources.find(h => h.id === out.appliedHoldingId);
      const input = out.evidenceJson.merger;
      if (!root || !sameScope(source, out) || !sameScope(root, out) ||
        normalized(root.companyName) !== normalized(source.companyName) ||
        (root.isin && root.isin !== "INE256C01024") ||
        !assetDateToIso((source as any).purchaseDate) ||
        assetDateToIso((source as any).purchaseDate) !== assetDateToIso((root as any).purchaseDate) ||
        Number((source as any).quantity) !== Number(input.oldQuantity)) return false;
      const legs = active.filter(row => row.linkedEventId === out.linkedEventId);
      return legs.length === 3 && legs.every(row => sameScope(row, out) &&
        row.tenantId === out.tenantId && !row.positionLinkBlocked) &&
        legs.some(row => row.action === "MERGER_IN" && row.evidenceJson?.demergerLeg === "RETAINED" &&
          row.appliedHoldingId === out.appliedHoldingId) &&
        legs.some(row => row.action === "MERGER_IN" && row.evidenceJson?.demergerLeg !== "RETAINED" &&
          row.isin === "INE2WKE01011") &&
        !current.some(h => sameScope(h, source) &&
          (h.isin === "INE256C01024" || names.has(normalized(h.companyName))));
    });
    return matches.length === 1 ? { ...source, isin: "INE256C01024" } : source;
  });
}

/**
 * Read-only display metadata. Allotment is not an acquisition cash flow and
 * must never replace the holding's original investment date.
 */
export function projectDemergerDisplayDates<T extends InvestmentPosition>(
  tenantId: string, holdings: T[], trades: LinkedTrade[],
): Array<T & { demergerAllotmentDate?: string }> {
  const active = selectCurrentLedgerVersions(trades as Leg[]);
  return holdings.map(h => {
    const receipts = active.filter(row => row.tenantId === tenantId &&
      row.action === "MERGER_IN" && row.linkedEventId && !row.positionLinkBlocked &&
      row.evidenceJson?.merger?.actionType === "DEMERGER" &&
      row.evidenceJson?.demergerLeg !== "RETAINED" &&
      row.appliedHoldingId === h.id && row.portfolioId === h.portfolioId &&
      row.entityId === h.entityId && currency(row.currency) === currency(h.currency));
    if (receipts.length !== 1) return h;
    const receipt = receipts[0];
    const date = assetDateToIso(receipt.evidenceJson.merger.mergerDate);
    if (!date || assetDateToIso(receipt.tradeDate) !== date) return h;
    const scopedLegs = active.filter(row => row.tenantId === tenantId &&
      row.linkedEventId === receipt.linkedEventId && !row.positionLinkBlocked &&
      row.portfolioId === h.portfolioId && row.entityId === h.entityId &&
      currency(row.currency) === currency(h.currency));
    if (!scopedLegs.some(row => row.action === "MERGER_OUT" && row.appliedHoldingId !== h.id) ||
      !scopedLegs.some(row => row.action === "MERGER_IN" && row.evidenceJson?.demergerLeg === "RETAINED" &&
        row.appliedHoldingId !== h.id)) return h;
    return { ...h, demergerAllotmentDate: date };
  });
}

function retainedLegs(tenantId: string, current: InvestmentPosition[], trades: LinkedTrade[]) {
  return selectCurrentLedgerVersions(trades as Leg[]).filter(row =>
    row.tenantId === tenantId && row.action === "MERGER_OUT" &&
    row.evidenceJson?.merger?.actionType === "DEMERGER" && row.linkedEventId &&
    current.some(h => (h.id === row.appliedHoldingId || h.positionId === row.appliedHoldingId) && h.portfolioId === row.portfolioId &&
      h.entityId === row.entityId && currency(h.currency) === currency(row.currency) &&
      (h.rawRowJson as any)?.mergerEventId === row.linkedEventId));
}

/**
 * Link-only checkpoints, never replacement valuations or purchase cash flows.
 * A legacy exact-copy match must compare the position BEFORE its cost split.
 * The report still receives the real, post-demerger holdings.
 */
export function projectDemergerLinkCheckpoints(
  tenantId: string, current: InvestmentPosition[], trades: LinkedTrade[], corrections: Checkpoint[],
): InvestmentPosition[] {
  const legs = retainedLegs(tenantId, current, trades);
  return current.map(h => {
    const actions = legs.filter(row => row.appliedHoldingId === h.id || row.appliedHoldingId === h.positionId);
    if (actions.length !== 1) return h;
    const eventId = actions[0].linkedEventId;
    const checkpointId = actions[0].appliedHoldingId!;
    const checkpoints = corrections.filter(c => c.tenantId === tenantId && c.holdingId === checkpointId &&
      c.afterValues?.rawRowJson?.mergerEventId === eventId &&
      c.beforeValues?.rawRowJson?.mergerEventId !== eventId);
    if (checkpoints.length !== 1) return h;
    const before = checkpoints[0].beforeValues;
    if (before?.id !== checkpointId || before.entityId !== h.entityId ||
      currency(before.currency) !== currency(h.currency) ||
      before.companyName !== h.companyName ||
      assetDateToIso(before.purchaseDate) !== assetDateToIso((h as any).purchaseDate) ||
      !(Number.isFinite(before.quantity) && before.quantity > 0) ||
      !(Number.isFinite(before.purchaseValue) && before.purchaseValue > 0)) return h;
    return { ...h, quantity: before.quantity, purchaseValue: before.purchaseValue } as InvestmentPosition;
  });
}

export async function loadDemergerLinkCheckpoints(
  tx: any, tenantId: string, current: InvestmentPosition[], trades: LinkedTrade[],
) {
  const ids = [...new Set(retainedLegs(tenantId, current, trades).map(row => row.appliedHoldingId!))];
  if (!ids.length) return current;
  const corrections = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, "equity_holding"),
    inArray(holdingCorrections.holdingId, ids),
  ));
  return projectDemergerLinkCheckpoints(tenantId, current, trades, corrections);
}

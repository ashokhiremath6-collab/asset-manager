import type { TradeTransaction } from "@shared/schema";
import { selectCurrentLedgerVersions, tradeCashFlowIdentityKey } from "./holding-xirr-cashflows";

/**
 * Resolve whole correction components before deciding what to archive.
 * A retired cross-position chain stays in the ledger unchanged: it cannot
 * contribute a current trade, and removing half could revive its ancestor.
 */
export function resolveStockRemovalHistory(
  ledger: TradeTransaction[], holdingId: string, owner: string | null, identity: string,
) {
  const byId = new Map(ledger.map(trade => [trade.id, trade]));
  const adjacent = new Map<string, Set<string>>();
  for (const trade of ledger) {
    for (const parent of [trade.reversalOfTransactionId, trade.correctionOfTransactionId]) {
      if (!parent) continue;
      for (const [a, b] of [[trade.id, parent], [parent, trade.id]]) {
        if (!adjacent.has(a)) adjacent.set(a, new Set());
        adjacent.get(a)!.add(b);
      }
    }
  }
  const seeds = ledger.filter(trade => trade.appliedHoldingId === holdingId ||
    (!trade.appliedHoldingId && tradeCashFlowIdentityKey(trade) === identity));
  if (selectCurrentLedgerVersions(ledger).some(trade => trade.appliedHoldingId === holdingId && trade.action.startsWith("MERGER_"))) {
    throw new Error("This position includes a merger. Undo the complete merger from Add / update → Merger shares before removing it.");
  }
  const visited = new Set<string>();
  const archived: TradeTransaction[] = [];
  const retainedRetiredIds: string[] = [];
  for (const seed of seeds) {
    if (visited.has(seed.id)) continue;
    const pending = [seed.id];
    const component: TradeTransaction[] = [];
    while (pending.length) {
      const id = pending.pop()!;
      if (visited.has(id)) continue;
      visited.add(id);
      const trade = byId.get(id);
      if (!trade) throw new Error("Some linked history is missing from this portfolio. Review the linked transactions before deleting.");
      component.push(trade);
      pending.push(...(adjacent.get(id) || []));
    }
    if (component.some(trade => trade.switchPairId)) {
      throw new Error("This entry includes a linked fund switch. Review both switch legs before deleting.");
    }
    const current = selectCurrentLedgerVersions(component);
    const crossesPosition = component.some(trade =>
      (trade.entityId || null) !== owner ||
      (trade.appliedHoldingId && trade.appliedHoldingId !== holdingId));
    if (!current.length && crossesPosition) {
      retainedRetiredIds.push(...component.map(trade => trade.id));
      continue;
    }
    // Superseded same-owner ancestors may reference an older snapshot. Only
    // allow this when the surviving rows belong to the selected position and
    // every external ancestor has the exact same security identity.
    if (component.some(trade => (trade.entityId || null) !== owner ||
        (trade.appliedHoldingId && trade.appliedHoldingId !== holdingId &&
          tradeCashFlowIdentityKey(trade) !== identity)) ||
      current.some(trade => trade.appliedHoldingId && trade.appliedHoldingId !== holdingId)) {
      throw new Error("Active transaction history belongs to another position or owner. It was not removed. Review the linked transactions before deleting.");
    }
    archived.push(...component);
  }
  return { archived, retainedRetiredIds };
}
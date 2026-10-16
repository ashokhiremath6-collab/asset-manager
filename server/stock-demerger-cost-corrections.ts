import { and, eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { holdingCorrections, tradeTransactions } from "@shared/schema";
import { mergerAmounts, type StockMergerInput } from "@shared/stock-merger";
import { stockMergerBook, StockMergerError, writeHolding } from "./stock-mergers";
import { acquirePortfolioWriteLock } from "./portfolio-write-lock";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";
import { resolveStockLedgerSnapshotLinks } from "./stock-ledger-snapshot-links";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { closeStockNumber, replayDemergerHistory } from "./stock-demerger-history";
import { reviewedDemergerCostBasis } from "./reviewed-demerger-cost-basis";
import type { DbClient } from "./storage";

const request = z.object({
  requestId: z.string().uuid(), expectedVersion: z.string().length(64),
  purchaseValue: z.number().finite().nonnegative(),
  reason: z.string().trim().min(1).max(1000),
}).strict();
function fail(message: string): never { throw new StockMergerError(message); }

/** Only the cost split is replaceable. Dates, shares and actual cash stay unchanged. */
async function context(tx: DbClient, tenantId: string, holdingId: string) {
  const candidates = await tx.select().from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.appliedHoldingId, holdingId),
    eq(tradeTransactions.action, "MERGER_IN")));
  const incoming = candidates.filter(l => l.evidenceJson?.merger?.actionType === "DEMERGER" &&
    l.evidenceJson?.demergerLeg !== "RETAINED" && !l.reversalOfTransactionId);
  if (!incoming.length) return null;
  const eventIds = [...new Set(incoming.map(l => l.linkedEventId))];
  if (eventIds.length !== 1) fail("Choose a holding with one recorded demerger to correct its cost.");
  const eventId = eventIds[0]!;
  const history = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, "stock_merger"),
    eq(holdingCorrections.holdingId, eventId))).orderBy(holdingCorrections.version);
  if (history.length !== 1 || history[0].afterValues.status !== "APPLIED") return null;
  const event = history[0], portfolioId = String(event.afterValues.portfolioId);
  const book = await stockMergerBook(tx, tenantId, portfolioId);
  const ledger = await tx.select().from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.portfolioId, portfolioId)));
  const active = selectCurrentLedgerVersions(ledger);
  const legs = active.filter(l => l.linkedEventId === eventId);
  const out = legs.find(l => l.action === "MERGER_OUT");
  const retained = legs.find(l => l.action === "MERGER_IN" && l.evidenceJson?.demergerLeg === "RETAINED");
  const received = legs.find(l => l.action === "MERGER_IN" && l.evidenceJson?.demergerLeg !== "RETAINED");
  if (!out || !retained || !received || received.appliedHoldingId !== holdingId ||
    legs.length !== 3 + legs.filter(l => l.action === "MERGER_CASH").length ||
    legs.filter(l => l.action === "MERGER_CASH").length > 1)
    fail("The saved demerger legs are incomplete; no cost was changed.");
  const input = out.evidenceJson!.merger as StockMergerInput;
  const original = event.beforeValues.input as StockMergerInput;
  const revisions = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, "stock_demerger_cost"),
    eq(holdingCorrections.holdingId, eventId))).orderBy(holdingCorrections.version);
  const approved = revisions.at(-1)?.afterValues.input || original;
  if (!isDeepStrictEqual(input, approved) ||
    !isDeepStrictEqual({ ...input, costAllocationPercent: original.costAllocationPercent }, original) ||
    legs.some(l => l.entityId !== input.entityId || l.currency !== input.currency ||
      !isDeepStrictEqual(l.evidenceJson?.merger, input) || l.reversalOfTransactionId || l.correctionOfTransactionId))
    fail("The saved demerger evidence conflicts with its audit history.");
  const source = book.current.find(h => h.id === out.appliedHoldingId);
  const target = book.current.find(h => h.id === received.appliedHoldingId);
  if (!source || !target || target.quantity <= 0 || retained.appliedHoldingId !== source.id ||
    [source, target].some(h => h.entityId !== input.entityId || (h.currency || "INR") !== input.currency))
    fail("The linked current share positions could not be identified safely.");
  const linked = await resolveStockLedgerSnapshotLinks(tx, tenantId,
    book.current.map(h => ({ ...h, portfolioId })), ledger);
  const prepared = prepareDirectStockWorkingHistory(book.current.map(h => ({ ...h, portfolioId })), linked);
  const rowsFor = (id: string) => prepared.filter(r => r.appliedHoldingId === id && r.linkedEventId !== eventId &&
    !r.id.startsWith("saved-purchase:") && r.entityId === input.entityId && (r.currency || "INR") === input.currency);
  const sourceRows = rowsFor(source.id), targetRows = rowsFor(target.id);
  const basis = reviewedDemergerCostBasis(out, received);
  const costs = (percent: number) => {
    const amounts = mergerAmounts({ ...input, costAllocationPercent: percent });
    const src = sourceRows.length ? replayDemergerHistory(sourceRows,
      input.eligibilityDate || input.mergerDate, percent, undefined, basis) : null;
    if (src && (!closeStockNumber(src.eligible.quantity, input.oldQuantity) ||
      !closeStockNumber(src.current.quantity, source.quantity)))
      fail("Original share quantities changed; review the linked history first.");
    if (!src && !closeStockNumber(source.quantity, input.oldQuantity))
      fail("Original share movements are missing.");
    const prior = event.beforeValues.targetEffective as any;
    const child = targetRows.length ? replayDemergerHistory(targetRows, input.mergerDate, 0,
      { date: input.mergerDate, quantity: input.receivedQuantity, cost: amounts.carriedCost }, basis) : null;
    if (child ? !closeStockNumber(child.current.quantity, target.quantity)
      : !closeStockNumber(target.quantity, Number(prior?.quantity || 0) + input.receivedQuantity))
      fail("Receiving share quantities changed; review the linked history first.");
    return { source: src?.current.cost ?? input.originalCost * (100 - percent) / 100,
      target: child?.current.cost ?? Number(prior?.purchaseValue || 0) + amounts.carriedCost, ...amounts };
  };
  const version = createHash("sha256").update(JSON.stringify([book.current, ledger, revisions, event])).digest("hex");
  return { book, portfolioId, eventId, input, source, target, legs, revisions, costs, version };
}

export async function reviewDemergerCost(tx: DbClient, tenantId: string, holdingId: string, purchaseValue?: number) {
  const c = await context(tx, tenantId, holdingId);
  if (!c) return null;
  const oldTarget = Number(c.target.purchaseValue ?? c.target.quantity * Number(c.target.avgCost || 0));
  const desired = purchaseValue ?? oldTarget;
  if (!Number.isFinite(desired) || desired < 0) throw new StockMergerError("Enter a non-negative purchase value.", 400);
  const old = c.costs(c.input.costAllocationPercent!);
  const zero = c.costs(0), full = c.costs(100);
  if (!(full.target - zero.target > 0)) fail("There are no remaining allotted shares whose cost can be corrected.");
  const percent = c.input.costAllocationPercent! + (desired - oldTarget) * 100 / (full.target - zero.target);
  if (percent < 0 || percent > 100) fail("The revised cost exceeds the total acquisition cost available for allocation.");
  const next = c.costs(percent);
  const oldSource = Number(c.source.purchaseValue ?? c.source.quantity * Number(c.source.avgCost || 0));
  // Preserve existing approved checkpoints; only change the reviewed allocation delta.
  const sourceCost = oldSource + next.source - old.source;
  if (sourceCost < -0.02) fail("The revised split would make the original shares' cost negative.");
  return { eventId: c.eventId, portfolioId: c.portfolioId,
    expectedVersion: createHash("sha256").update(JSON.stringify([c.version, desired])).digest("hex"), currency: c.input.currency,
    source: { id: c.source.id, name: c.source.companyName, quantity: c.source.quantity,
      beforeCost: oldSource, afterCost: Math.max(0, sourceCost) },
    target: { id: c.target.id, name: c.target.companyName, quantity: c.target.quantity,
      beforeCost: oldTarget, afterCost: desired, avgCost: desired / c.target.quantity },
    originalCost: c.input.originalCost, previousAllocationPercent: c.input.costAllocationPercent!,
    allocationPercent: percent, retainedCost: c.input.originalCost * (100 - percent) / 100,
    carriedCost: next.carriedCost, fractionalCost: next.fractionalCost,
  };
}

export async function correctDemergerCost(tx: DbClient, tenantId: string, actor: string, holdingId: string, body: unknown) {
  const parsed = request.safeParse(body);
  if (!parsed.success) throw new StockMergerError(parsed.error.issues.map(i => i.message).join(" "), 400);
  const req = parsed.data;
  const initial = await context(tx, tenantId, holdingId);
  if (!initial) throw new StockMergerError("Recorded demerger not found.", 404);
  await acquirePortfolioWriteLock(tx, tenantId, initial.portfolioId);
  const c = await context(tx, tenantId, holdingId);
  if (!c) fail("The demerger changed. Reopen the correction.");
  const previous = c.revisions.find(r => r.afterValues.requestId === req.requestId);
  if (previous) {
    if (!isDeepStrictEqual(previous.beforeValues.request, req)) fail("This correction ID was already used for different details.");
    return previous.afterValues.review;
  }
  const review = (await reviewDemergerCost(tx, tenantId, holdingId, req.purchaseValue))!;
  if (review.expectedVersion !== req.expectedVersion) fail("The holding or history changed. Review the cost correction again.");
  const input = { ...c.input, costAllocationPercent: review.allocationPercent };
  const newLegs = [];
  for (const leg of c.legs) {
    const evidenceJson = { ...leg.evidenceJson, merger: input, fractionalCost: review.fractionalCost,
      carriedCost: leg.evidenceJson?.demergerLeg === "RETAINED" ? review.retainedCost : review.carriedCost };
    const values = { evidenceJson, ...(leg.action === "MERGER_CASH"
      ? { realizedGain: Number(leg.amount) - review.fractionalCost } : {}) };
    await tx.update(tradeTransactions).set(values).where(and(eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.id, leg.id)));
    newLegs.push({ ...leg, ...values });
  }
  for (const [holding, cost] of [[c.source, review.source.afterCost], [c.target, review.target.afterCost]] as const) {
    const value = Number(holding.currentValue || 0);
    await writeHolding(tx, tenantId, actor, c.book.rawRows.find(h => h.id === holding.id)!, holding, {
      purchaseValue: cost, avgCost: holding.quantity > 0 ? cost / holding.quantity : 0,
      gainValue: value - cost, gainPct: cost > 0 ? (value - cost) / cost * 100 : null, irr: null,
    }, `Reviewed linked demerger cost correction: ${req.reason}`);
  }
  await tx.insert(holdingCorrections).values({ tenantId, actorUserId: actor,
    holdingFamily: "stock_demerger_cost", holdingId: c.eventId, version: c.revisions.length + 1,
    correctionMode: "DIRECT", reason: req.reason,
    beforeValues: { request: req, legs: c.legs, source: c.source, target: c.target },
    afterValues: { portfolioId: c.portfolioId, requestId: req.requestId, input, review, legs: newLegs } });
  return review;
}

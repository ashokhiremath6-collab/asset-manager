import { and, eq, inArray, sql } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { entities, equityHoldings, holdingCorrections, portfolios, snapshots, tradeTransactions, type EquityHolding } from "@shared/schema";
import { stockMergerInput, stockMergerSettlementInput, mergerAmounts, type StockMergerInput } from "@shared/stock-merger";
import { assetDateToIso } from "@shared/asset-date";
import { isImmaterialInrDifference } from "@shared/financial-materiality";
import { applyHoldingCorrectionOverlay } from "./holding-corrections";
import { selectDashboardSnapshotForScope } from "./dashboard-snapshot-scope";
import { acquirePortfolioWriteLock } from "./portfolio-write-lock";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { prepareDirectStockWorkingHistory, markDirectStockIdentityConflicts } from "./direct-stock-working-history";
import { resolveStockLedgerSnapshotLinks } from "./stock-ledger-snapshot-links";
import { closeStockNumber, replayDemergerHistory } from "./stock-demerger-history";
import type { DbClient } from "./storage";

export class StockMergerError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
const fail = (message: string): never => { throw new StockMergerError(message); };
const normalized = (value: unknown) => String(value || "").trim().toUpperCase();

async function demergerEvidence(tx: DbClient, tenantId: string, portfolioId: string, source: any, date: string,
  requireEligibility = true, currentHoldings: any[] = [source]) {
  const ledger = await tx.select().from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.portfolioId, portfolioId)));
  const scopedHoldings = markDirectStockIdentityConflicts(currentHoldings.map(h => ({ ...h, portfolioId })));
  if (scopedHoldings.find(h => h.id === source.id)?.workingHistoryIssue)
    fail("Conflicting current security identities must be resolved before reconstructing the demerger.");
  const linkedLedger = await resolveStockLedgerSnapshotLinks(tx, tenantId, scopedHoldings, ledger);
  const rows = prepareDirectStockWorkingHistory(scopedHoldings, linkedLedger)
    .filter(r => r.appliedHoldingId === source.id && !r.id.startsWith("saved-purchase:") &&
      (r.entityId || null) === (source.entityId || null) && normalized(r.currency || "INR") === normalized(source.currency || "INR"))
    .sort((a, b) => a.id.localeCompare(b.id));
  const cost = Number(source.purchaseValue ?? source.quantity * Number(source.avgCost || 0));
  const version = createHash("sha256").update(JSON.stringify([source.id, source.version, source.quantity, cost,
    source.entityId, source.currency, date, rows])).digest("hex");
  if (!rows.length) {
    const purchaseDate = assetDateToIso(source.purchaseDate);
    if (!purchaseDate || (requireEligibility && (purchaseDate > date || source.quantity <= 0)) || source.rawRowJson?.mergerEventId)
      fail("Complete acquisition history is required to establish shares eligible on the record date.");
    return { rows, version, verifiedHistory: false, currentCostAdjustment: 0, eligible: { quantity: source.quantity, cost },
      current: { quantity: source.quantity, cost }, purchaseDate, latestTradeDate: date };
  }
  let replay;
  try { replay = replayDemergerHistory(rows, date); } catch (error) { fail((error as Error).message); }
  if (!closeStockNumber(replay!.current.quantity, source.quantity))
    fail(`Actual dated trades do not reconcile to the current shares: history ${replay!.current.quantity}, saved ${source.quantity}. Review the missing or corrected history first.`);
  const currentCostAdjustment = cost - replay!.current.cost;
  if (!closeStockNumber(replay!.current.cost, cost) &&
    !isImmaterialInrDifference(currentCostAdjustment, source.currency || "INR"))
    fail(`Actual dated trades do not reconcile to the current acquisition cost: history ${replay!.current.cost.toFixed(2)}, saved ${cost.toFixed(2)} (${source.currency || "INR"}). Review the missing or corrected history first.`);
  if (requireEligibility && (!(replay!.eligible.quantity > 0) || !replay!.purchaseDate))
    fail("No evidenced original shares were eligible on this record date.");
  // Apply only the new corporate action's cost delta. A tolerated discrepancy
  // must not silently replace the already reviewed current acquisition basis.
  return { ...replay!, rows, version, verifiedHistory: true, currentCostAdjustment };
}

export async function previewStockDemerger(tx: DbClient, tenantId: string, portfolioId: string, sourceId: string, date: string,
  details?: { allocationPercent: number; receivedQuantity: number; ratioOld: number; ratioNew: number; newTicker: string; newIsin: string; allotmentDate: string }) {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date ||
    date > new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })) fail("Enter a valid, non-future record date.");
  const book = await stockMergerBook(tx, tenantId, portfolioId);
  const source = book.current.find(h => h.id === sourceId);
  if (!source) fail("The original holding is no longer current.");
  const evidence = await demergerEvidence(tx, tenantId, portfolioId, source, date, true, book.current);
  let projection: Record<string, unknown> = {};
  if (details) {
    const d = details;
    if (![d.allocationPercent, d.receivedQuantity, d.ratioOld, d.ratioNew].every(Number.isFinite) ||
      d.allocationPercent < 0 || d.allocationPercent > 100 || d.receivedQuantity <= 0 || d.ratioOld <= 0 || d.ratioNew <= 0 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(d.allotmentDate) || d.allotmentDate < date)
      fail("Enter a valid published allocation, ratio, allotment and dates before reviewing.");
    const amounts = mergerAmounts({ actionType: "DEMERGER", oldQuantity: evidence.eligible.quantity,
      originalCost: evidence.eligible.cost, costAllocationPercent: d.allocationPercent,
      ratioOld: d.ratioOld, ratioNew: d.ratioNew, receivedQuantity: d.receivedQuantity });
    const targets = book.current.filter(h => h.id !== source!.id && h.entityId === source!.entityId &&
      ((d.newIsin && normalized(h.isin) === normalized(d.newIsin)) || (d.newTicker && normalized(h.ticker) === normalized(d.newTicker))));
    if (targets.length > 1) fail("Multiple receiving holdings match; resolve duplicates before reviewing.");
    const target = targets[0];
    const targetHistory = target ? await demergerEvidence(tx, tenantId, portfolioId, target, d.allotmentDate, false, book.current) : null;
    const targetCost = targetHistory?.verifiedHistory
      ? replayDemergerHistory(targetHistory.rows, d.allotmentDate, 0,
        { date: d.allotmentDate, quantity: d.receivedQuantity, cost: amounts.carriedCost }).current.cost + targetHistory.currentCostAdjustment
      : Number(targetHistory?.current.cost || 0) + amounts.carriedCost;
    projection = { sourceCurrentCost: evidence.verifiedHistory
      ? replayDemergerHistory(evidence.rows, date, d.allocationPercent).current.cost + evidence.currentCostAdjustment
      : evidence.eligible.cost * (100 - d.allocationPercent) / 100,
      receivingCurrentQuantity: Number(target?.quantity || 0) + d.receivedQuantity,
      receivingCurrentCost: targetCost, targetEligibilityVersion: targetHistory?.version || "NONE",
      latestTradeDate: [evidence.latestTradeDate, targetHistory?.latestTradeDate || d.allotmentDate].sort().at(-1) };
  }
  return { eligibleQuantity: evidence.eligible.quantity, eligibleCost: evidence.eligible.cost,
    purchaseDate: evidence.purchaseDate, currentQuantity: source!.quantity,
    currentCost: evidence.current.cost, latestTradeDate: evidence.latestTradeDate,
    eligibilityVersion: evidence.version, verifiedHistory: evidence.verifiedHistory, ...projection };
}

export async function stockMergerBook(tx: DbClient, tenantId: string, portfolioId: string) {
  const [portfolio] = await tx.select().from(portfolios).where(and(eq(portfolios.id, portfolioId), eq(portfolios.tenantId, tenantId)));
  if (!portfolio || portfolio.type !== "DIRECT_EQUITY") throw new StockMergerError("Direct Stocks portfolio not found.", 404);
  const snapshotRows = await tx.select().from(snapshots).where(eq(snapshots.portfolioId, portfolioId));
  const rawRows = snapshotRows.length ? await tx.select().from(equityHoldings).where(inArray(equityHoldings.snapshotId, snapshotRows.map(s => s.id))) : [];
  const corrections = rawRows.length ? await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, "equity_holding"),
    inArray(holdingCorrections.holdingId, rawRows.map(h => h.id)),
  )).orderBy(holdingCorrections.version) : [];
  const effective = rawRows.map(h => {
    const history = corrections.filter(c => c.holdingId === h.id);
    const overlaid = applyHoldingCorrectionOverlay(h, history, "equity_holding");
    return { ...overlaid,
      entityId: overlaid.entityId || portfolio.entityId || null, version: history.at(-1)?.version || 0 } as EquityHolding & { version: number };
  });
  const selected = selectDashboardSnapshotForScope(portfolio, snapshotRows.map(s => ({
    latest: s, holdings: effective.filter(h => h.snapshotId === s.id),
  })), null, false);
  return { portfolio, snapshotRows, rawRows, effective, current: selected?.holdings || [], latest: selected?.latest };
}

export async function writeHolding(tx: DbClient, tenantId: string, actor: string, raw: EquityHolding,
  effective: EquityHolding & { version: number }, values: Partial<EquityHolding>, reason: string) {
  await tx.insert(holdingCorrections).values({ tenantId, actorUserId: actor, holdingFamily: "equity_holding",
    holdingId: raw.id, version: effective.version + 1, correctionMode: "DIRECT",
    beforeValues: { ...effective }, afterValues: values, reason });
  await tx.update(equityHoldings).set(values).where(eq(equityHoldings.id, raw.id));
}
async function refreshTotals(tx: DbClient, ids: string[]) {
  for (const id of [...new Set(ids)]) {
    const rows = await tx.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, id));
    await tx.update(snapshots).set({ totalValue: rows.reduce((sum, h) => sum + Number(h.currentValue || 0), 0) }).where(eq(snapshots.id, id));
  }
}

export async function saveStockMerger(tx: DbClient, tenantId: string, actor: string, portfolioId: string, body: unknown) {
  const parsed = stockMergerInput.safeParse(body);
  if (!parsed.success) throw new StockMergerError(parsed.error.issues.map(i => i.message).join(" "), 400);
  const input = parsed.data;
  const demerger = input.actionType === "DEMERGER";
  const actionLabel = demerger ? "Demerger" : "Merger";
  await acquirePortfolioWriteLock(tx, tenantId, portfolioId);
  const previous = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, "stock_merger"),
    eq(holdingCorrections.holdingId, input.requestId),
  )).orderBy(holdingCorrections.version);
  if (previous.length) {
    if (!isDeepStrictEqual(stockMergerInput.parse(previous[0].beforeValues.input), input) || previous[0].afterValues.portfolioId !== portfolioId) fail("This submission ID was already used. Reopen the form.");
    if (previous.length > 1) fail("This merger was undone. Reopen the form for a new entry.");
    return previous[0].afterValues;
  }
  const otherEvents = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, "stock_merger"),
    sql`${holdingCorrections.afterValues}->>'portfolioId' = ${portfolioId}`,
  ));
  if (otherEvents.some(e => e.version === 1 &&
      !otherEvents.some(undo => undo.holdingId === e.holdingId && undo.version > 1) &&
      (e.beforeValues.input as StockMergerInput)?.entityId === input.entityId &&
      (e.beforeValues.input as StockMergerInput)?.mergerDate === input.mergerDate &&
      normalized((e.beforeValues.input as StockMergerInput)?.oldName) === normalized(input.oldName) &&
      normalized((e.beforeValues.input as StockMergerInput)?.newName) === normalized(input.newName))) {
    fail("This owner's merger is already recorded for that date. Undo the existing entry before replacing it.");
  }
  const book = await stockMergerBook(tx, tenantId, portfolioId);
  if (book.portfolio.entityId && input.entityId !== book.portfolio.entityId) fail("Choose the owner of this portfolio.");
  if (input.entityId) {
    const [owner] = await tx.select({ id: entities.id }).from(entities).where(and(eq(entities.id, input.entityId), eq(entities.tenantId, tenantId)));
    if (!owner) fail("The owner does not belong to this workspace.");
  }
  const source = input.mode === "EXISTING" ? book.current.find(h => h.id === input.sourceHoldingId) : null;
  if (input.mode === "EXISTING" && !source) fail("The original holding is no longer current. Refresh the list.");
  if (source) {
    const sourceCost = source.purchaseValue ?? source.quantity * Number(source.avgCost || 0);
    if (source.version !== input.expectedVersion || (!demerger && source.quantity !== input.oldQuantity) ||
        source.companyName !== input.oldName || (!demerger && sourceCost !== input.originalCost) || source.entityId !== input.entityId ||
        normalized(source.currency || book.portfolio.currency || "INR") !== input.currency) fail("The original holding changed. Refresh and review the quantity, cost and owner.");
    const purchaseDate = assetDateToIso(source.purchaseDate);
    if (!demerger && purchaseDate && purchaseDate !== input.originalPurchaseDate) fail("Use the original holding's saved purchase date, or correct that date before recording the merger.");
    if (!demerger && source.quantity <= 0) fail("The original holding has no shares to exchange.");
    if ((input.newIsin && normalized(source.isin) === input.newIsin) ||
        (input.newTicker && normalized(source.ticker) === normalized(input.newTicker))) fail("The receiving security must differ from the original security. Use a split/bonus entry for the same security.");
  } else if (book.current.some(h => h.entityId === input.entityId && h.quantity > 0 && normalized(h.companyName) === normalized(input.oldName))) {
    fail("The original company already has a current holding for this owner. Choose Convert existing holding.");
  }
  const targets = book.current.filter(h => h.id !== source?.id && h.entityId === input.entityId &&
    ((input.newIsin && normalized(h.isin) === input.newIsin) || (input.newTicker && normalized(h.ticker) === normalized(input.newTicker))));
  if (targets.length > 1) fail("Multiple receiving holdings match. Resolve the duplicate positions before recording the merger.");
  const target = targets[0];
  if (demerger && !target && input.targetEligibilityVersion && input.targetEligibilityVersion !== "NONE")
    fail("The receiving holding changed. Review the demerger again.");
  if (target && ((input.newIsin && target.isin && normalized(target.isin) !== input.newIsin) ||
      normalized(target.currency || book.portfolio.currency || "INR") !== input.currency)) fail("Receiving holding identity or currency conflicts with this entry.");
  let snapshotId = target?.snapshotId || source?.snapshotId || book.current.find(h => h.entityId === input.entityId)?.snapshotId || book.latest?.id;
  if (!snapshotId) {
    const [created] = await tx.insert(snapshots).values({ portfolioId, asOfDate: input.valuationDate, totalValue: 0 }).returning();
    snapshotId = created.id;
  }
  const eligible = demerger && source ? await demergerEvidence(tx, tenantId, portfolioId, source,
    input.eligibilityDate || input.mergerDate, true, book.current) : null;
  if (eligible && (!closeStockNumber(eligible.eligible.quantity, input.oldQuantity) ||
    !closeStockNumber(eligible.eligible.cost, input.originalCost) || eligible.purchaseDate !== input.originalPurchaseDate ||
    (input.eligibilityVersion && eligible.version !== input.eligibilityVersion)))
    fail("Record-date eligibility or history changed. Review the reconstructed demerger again.");
  if (eligible && eligible.latestTradeDate > input.valuationDate)
    fail("Choose a valuation date on or after the latest recorded trade; current quantities cannot use an earlier price.");
  if (eligible?.rows.some(r => r.tradeDate! > (input.eligibilityDate || input.mergerDate)) && !input.eligibilityVersion)
    fail("Review the server-reconstructed historical eligibility before saving this backdated demerger.");
  let sourceReplay;
  if (eligible?.verifiedHistory) sourceReplay = replayDemergerHistory(eligible.rows,
    input.eligibilityDate || input.mergerDate, input.costAllocationPercent!);
  const amounts = mergerAmounts(input);
  const retainedCost = demerger ? input.originalCost * (100 - input.costAllocationPercent!) / 100 : 0;
  const targetQuantity = Number(target?.quantity || 0) + input.receivedQuantity;
  let targetCost = Number(target?.purchaseValue ?? (target ? target.quantity * Number(target.avgCost || 0) : 0)) + amounts.carriedCost;
  if (demerger && target) {
    const targetHistory = await demergerEvidence(tx, tenantId, portfolioId, target, input.mergerDate, false, book.current)
      .catch(error => { throw new StockMergerError(`Receiving-company history: ${(error as Error).message}`); });
    if (targetHistory.latestTradeDate > input.valuationDate) fail("Receiving-company trades follow the chosen valuation date.");
    if (input.targetEligibilityVersion && input.targetEligibilityVersion !== targetHistory.version)
      fail("Receiving-company history changed. Review the demerger again.");
    if (targetHistory.verifiedHistory) targetCost = replayDemergerHistory(targetHistory.rows, input.mergerDate, 0,
      { date: input.mergerDate, quantity: input.receivedQuantity, cost: amounts.carriedCost }).current.cost + targetHistory.currentCostAdjustment;
  }
  const targetValue = demerger ? targetQuantity * input.marketPrice
    : Number(target?.currentValue || 0) + input.receivedQuantity * input.marketPrice;
  const values = {
    quantity: targetQuantity, purchaseValue: targetCost, avgCost: targetCost / targetQuantity,
    currentValue: targetValue, marketPrice: targetValue / targetQuantity,
    gainValue: targetValue - targetCost, gainPct: targetCost ? (targetValue - targetCost) / targetCost * 100 : null,
    irr: null, purchaseDate: target
      ? (assetDateToIso(target.purchaseDate)
        ? [assetDateToIso(target.purchaseDate)!, input.originalPurchaseDate].sort()[0] : target.purchaseDate)
      : input.originalPurchaseDate,
    rawRowJson: { ...(target?.rawRowJson as object || {}), mergerValuationDate: input.valuationDate, mergerEventId: input.requestId },
  };
  const sourceRaw = source ? book.rawRows.find(h => h.id === source.id)! : null;
  const targetRaw = target ? book.rawRows.find(h => h.id === target.id)! : null;
  const affectedIds = [source?.id, target?.id].filter((id): id is string => !!id);
  const existingLinked = affectedIds.length ? await tx.select().from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId), inArray(tradeTransactions.appliedHoldingId, affectedIds),
  )) : [];
  if (source && sourceRaw) {
    const currentSourceCost = sourceReplay
      ? sourceReplay.current.cost + (eligible?.currentCostAdjustment || 0) : retainedCost;
    const retainedValue = source.quantity * Number(input.originalMarketPrice);
    await writeHolding(tx, tenantId, actor, sourceRaw, source, demerger ? {
      quantity: source.quantity, purchaseValue: currentSourceCost, avgCost: source.quantity > 0 ? currentSourceCost / source.quantity : 0,
      currentValue: retainedValue, marketPrice: input.originalMarketPrice!,
      gainValue: retainedValue - currentSourceCost,
      gainPct: currentSourceCost ? (retainedValue - currentSourceCost) / currentSourceCost * 100 : null, irr: null,
      rawRowJson: { ...(source.rawRowJson as object || {}), mergerEventId: input.requestId,
        mergerValuationDate: input.valuationDate },
    } : {
      quantity: 0, purchaseValue: 0, currentValue: 0, avgCost: 0, marketPrice: 0, gainValue: 0, gainPct: 0, irr: null,
      rawRowJson: { ...(source.rawRowJson as object || {}), __removedDirectStock: true, mergerEventId: input.requestId },
    }, demerger ? "Demerger: original shares retained; published acquisition-cost allocation applied."
      : "Merger: shares exchanged, not sold.");
  }
  let received: EquityHolding;
  if (target && targetRaw) {
    await writeHolding(tx, tenantId, actor, targetRaw, target, values, `${actionLabel}: non-cash shares added; original acquisition cost carried forward.`);
    [received] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, target.id));
  } else {
    [received] = await tx.insert(equityHoldings).values({ snapshotId, entityId: input.entityId,
      companyName: input.newName, ticker: input.newTicker || null, isin: input.newIsin || null,
      exchange: input.exchange, series: "EQ", currency: input.currency, ...values }).returning();
  }
  const base = { tenantId, portfolioId, portfolioName: book.portfolio.name, portfolioType: "DIRECT_EQUITY",
    entityId: input.entityId, assetType: "equity", currency: input.currency, tradeDate: input.mergerDate,
    linkedEventId: input.requestId, entryMode: "APPLIED", amount: 0, price: 0,
    notes: input.notes || "Non-cash merger share exchange.", correctedByUserId: actor,
    evidenceJson: { merger: input, carriedCost: amounts.carriedCost, fractionalCost: amounts.fractionalCost,
      ...(input.fractionalSettlement === "PENDING" ? {
        fractionalEntitlement: amounts.entitlement - input.receivedQuantity, fractionalSettlement: "PENDING",
      } : {}) },
  };
  const legs = await tx.insert(tradeTransactions).values([
    ...(source ? [{ ...base, action: "MERGER_OUT", quantity: input.oldQuantity,
      tradeDate: demerger ? input.eligibilityDate || input.mergerDate : input.mergerDate,
      name: source.companyName, ticker: source.ticker, isin: source.isin, exchange: source.exchange, series: source.series,
      appliedHoldingId: source.id, appliedSnapshotId: source.snapshotId }] : []),
    // Rebase the retained position's cost using existing non-cash ledger actions.
    // Its equal out/in quantities cancel; neither leg is a sale or a contribution.
    ...(demerger && source ? [{ ...base, action: "MERGER_IN", quantity: input.oldQuantity,
      tradeDate: input.eligibilityDate || input.mergerDate,
      name: source.companyName, ticker: source.ticker, isin: source.isin, exchange: source.exchange, series: source.series,
      appliedHoldingId: source.id, appliedSnapshotId: source.snapshotId,
      evidenceJson: { ...base.evidenceJson, carriedCost: retainedCost, demergerLeg: "RETAINED" },
      notes: `${input.notes} — Original shares retained unchanged; remaining acquisition cost allocated.` }] : []),
    { ...base, action: "MERGER_IN", quantity: input.receivedQuantity, name: received.companyName,
      ticker: received.ticker, isin: received.isin, exchange: received.exchange, series: received.series,
      appliedHoldingId: received.id, appliedSnapshotId: received.snapshotId },
    ...(input.fractionalCash > 0 ? [{ ...base, action: "MERGER_CASH", quantity: 0,
      name: received.companyName, ticker: received.ticker, isin: received.isin, exchange: received.exchange, series: received.series,
      amount: input.fractionalCash, realizedGain: input.fractionalCash - amounts.fractionalCost,
      tradeDate: input.cashDate!, appliedHoldingId: received.id, appliedSnapshotId: received.snapshotId }] : []),
  ]).returning();
  const result = { portfolioId, eventId: input.requestId, actionType: input.actionType, status: "APPLIED", receivedHoldingId: received.id,
    sourceHoldingId: source?.id || null, receivedQuantity: input.receivedQuantity, carriedCost: amounts.carriedCost,
    retainedCost,
    transactionIds: legs.map(l => l.id), targetVersion: target ? target.version + 1 : 0,
    existingLinkedTransactionIds: existingLinked.map(t => t.id),
    sourceVersion: source ? source.version + 1 : null, received };
  await tx.insert(holdingCorrections).values({ tenantId, actorUserId: actor, holdingFamily: "stock_merger",
    holdingId: input.requestId, version: 1, correctionMode: "MERGER",
    beforeValues: { input, sourceRaw, sourceEffective: source, targetRaw, targetEffective: target || null },
    afterValues: result, reason: `User recorded a non-cash ${actionLabel.toLowerCase()}; audit evidence and acquisition cost retained.` });
  await refreshTotals(tx, [snapshotId, ...(source ? [source.snapshotId] : [])]);
  return result;
}

export async function settleStockMergerFraction(tx: DbClient, tenantId: string, actor: string, portfolioId: string, eventId: string, body: unknown) {
  const parsed = stockMergerSettlementInput.safeParse(body);
  if (!parsed.success) throw new StockMergerError(parsed.error.issues.map(i => i.message).join(" "), 400);
  const receipt = parsed.data;
  await acquirePortfolioWriteLock(tx, tenantId, portfolioId);
  const history = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, "stock_merger"),
    eq(holdingCorrections.holdingId, eventId))).orderBy(holdingCorrections.version);
  const event = history[0];
  if (!event || event.afterValues.portfolioId !== portfolioId) throw new StockMergerError("Merger not found.", 404);
  if (history.length !== 1 || event.afterValues.status !== "APPLIED") fail("This corporate action is no longer active.");
  const costRevisions = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, "stock_demerger_cost"),
    eq(holdingCorrections.holdingId, eventId))).orderBy(holdingCorrections.version);
  const input = (costRevisions.at(-1)?.afterValues.input || event.beforeValues.input) as StockMergerInput;
  const saved = event.afterValues as any;
  const amounts = mergerAmounts(input);
  if (input.fractionalSettlement !== "PENDING" || !(amounts.entitlement - input.receivedQuantity > 1e-7))
    fail("This action has no pending fractional entitlement.");
  if (receipt.date < input.mergerDate || receipt.date > new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }))
    fail("Enter an actual receipt date on or after allotment and not in the future.");
  const legs = await tx.select().from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.linkedEventId, eventId)));
  const cash = legs.filter(l => l.action === "MERGER_CASH");
  if (cash.length) {
    if (cash.length === 1 && isDeepStrictEqual(cash[0].evidenceJson?.fractionalSettlementReceipt, receipt))
      return { eventId, portfolioId, transactionId: cash[0].id, ...receipt };
    fail("The fractional entitlement is already settled; a second receipt was not added.");
  }
  const received = legs.find(l => l.action === "MERGER_IN" && l.appliedHoldingId === saved.receivedHoldingId);
  if (!received) throw new StockMergerError("The saved receiving leg is missing; no settlement was recorded.");
  if (legs.length !== saved.transactionIds.length || legs.some(l =>
    !saved.transactionIds.includes(l.id) || l.portfolioId !== portfolioId || l.entityId !== input.entityId ||
    l.currency !== input.currency || l.reversalOfTransactionId || l.correctionOfTransactionId ||
    !isDeepStrictEqual(l.evidenceJson?.merger, input)))
    fail("The saved corporate-action evidence changed; no settlement was recorded.");
  const [transaction] = await tx.insert(tradeTransactions).values({
    tenantId, portfolioId, portfolioName: received.portfolioName, portfolioType: received.portfolioType,
    entityId: input.entityId, assetType: "equity", currency: input.currency,
    tradeDate: receipt.date, action: "MERGER_CASH", quantity: 0, amount: receipt.amount, price: 0,
    name: received.name, ticker: received.ticker, isin: received.isin, exchange: received.exchange,
    series: received.series, linkedEventId: eventId, entryMode: "APPLIED",
    appliedHoldingId: received.appliedHoldingId, appliedSnapshotId: received.appliedSnapshotId,
    realizedGain: receipt.amount - amounts.fractionalCost, notes: receipt.notes, correctedByUserId: actor,
    evidenceJson: { ...received.evidenceJson, fractionalSettlement: "RECEIVED", fractionalSettlementReceipt: receipt },
  }).returning();
  const result = { eventId, portfolioId, transactionId: transaction.id, ...receipt };
  await tx.insert(holdingCorrections).values({ tenantId, actorUserId: actor, holdingFamily: "stock_merger_settlement",
    holdingId: eventId, version: 1, correctionMode: "MERGER",
    beforeValues: { status: "PENDING", fractionalCost: amounts.fractionalCost },
    afterValues: result, reason: "Actual fractional-share cash received; original allotment and share balances unchanged." });
  return result;
}

export async function undoStockMerger(tx: DbClient, tenantId: string, actor: string, portfolioId: string, eventId: string) {
  await acquirePortfolioWriteLock(tx, tenantId, portfolioId);
  const history = await tx.select().from(holdingCorrections).where(and(eq(holdingCorrections.tenantId, tenantId),
    eq(holdingCorrections.holdingFamily, "stock_merger"), eq(holdingCorrections.holdingId, eventId))).orderBy(holdingCorrections.version);
  const event = history[0];
  if (!event || event.afterValues.portfolioId !== portfolioId) throw new StockMergerError("Merger not found.", 404);
  if (history.length > 1) fail("This merger has already been undone.");
  const saved = event.afterValues as any;
  const before = event.beforeValues as any;
  const book = await stockMergerBook(tx, tenantId, portfolioId);
  const target = book.effective.find(h => h.id === saved.receivedHoldingId);
  if (!target) throw new StockMergerError("The receiving holding no longer exists.");
  const source = book.effective.find(h => h.id === saved.sourceHoldingId);
  if (!target || target.version !== saved.targetVersion || (source && source.version !== saved.sourceVersion) ||
      (saved.sourceHoldingId && !source) || !book.current.some(h => h.id === target.id)) fail("A holding changed or a newer statement was imported. Resolve later changes before undoing this merger.");
  const targetRaw = book.rawRows.find(h => h.id === target.id)!;
  if (!isDeepStrictEqual(targetRaw, saved.received)) fail("The receiving holding changed. Review later changes before undoing.");
  const linkedIds = [target.id, ...(source ? [source.id] : [])];
  const linked = await tx.select().from(tradeTransactions).where(and(eq(tradeTransactions.tenantId, tenantId),
    inArray(tradeTransactions.appliedHoldingId, linkedIds)));
  if (linked.some(t => !saved.transactionIds.includes(t.id) && !saved.existingLinkedTransactionIds.includes(t.id))) fail("Later transactions use these holdings. Undo or correct them first.");
  const withoutIdentity = (h: any) => {
    const { id, snapshotId, version, ...values } = h;
    return values;
  };
  if (source) await writeHolding(tx, tenantId, actor, book.rawRows.find(h => h.id === source.id)!, source,
    withoutIdentity(before.sourceEffective), "Undo merger: restore original position.");
  await writeHolding(tx, tenantId, actor, targetRaw, target,
    before.targetEffective ? withoutIdentity(before.targetEffective) : {
      quantity: 0, purchaseValue: 0, currentValue: 0, avgCost: 0, marketPrice: 0, gainValue: 0, gainPct: 0, irr: null,
      rawRowJson: { __removedDirectStock: true },
    }, "Undo merger: restore receiving position without a sale.");
  const legs = linked.filter(t => saved.transactionIds.includes(t.id));
  if (legs.length !== saved.transactionIds.length) fail("Merger history is incomplete; nothing was changed.");
  for (const leg of legs) await tx.insert(tradeTransactions).values({
    ...leg, id: undefined, createdAt: undefined, reversalOfTransactionId: leg.id, correctionOfTransactionId: null,
    entryMode: "HISTORY_ONLY", reversalReason: "User undid the merger; original positions restored.",
    correctedByUserId: actor, amount: leg.amount == null ? null : -leg.amount,
    realizedGain: leg.realizedGain == null ? null : -leg.realizedGain,
  });
  await tx.insert(holdingCorrections).values({ tenantId, actorUserId: actor, holdingFamily: "stock_merger",
    holdingId: eventId, version: 2, correctionMode: "MERGER_UNDO", beforeValues: saved,
    afterValues: { ...saved, status: "UNDONE" }, reason: "User undid the complete merger atomically." });
  await refreshTotals(tx, [target.snapshotId, ...(source ? [source.snapshotId] : [])]);
  return { ok: true };
}
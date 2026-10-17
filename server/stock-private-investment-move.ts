import { createHash, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { assetDateToIso } from "@shared/asset-date";
import { canMoveStockToPrivateInvestment, type StockPrivateInvestmentMovePreview } from "@shared/stock-private-investment-move";
import { assetValuationObservations, holdingCorrections, privateInvestments } from "@shared/schema";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { loadDatedStockContext } from "./direct-stock-dated-service";
import { removeDirectStockHolding } from "./direct-stock-removal";
import { stockHoldingValuation } from "./stock-holding-performance";
import { acquirePortfolioWriteLock } from "./portfolio-write-lock";
import { overlayHoldingRows } from "./holding-corrections";
import { manualAssetCashFlows } from "@shared/schema";
import type { DbClient } from "./storage";

export class StockPrivateInvestmentMoveError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const fail = (message: string): never => { throw new StockPrivateInvestmentMoveError(409, message); };
const amount = (value: unknown, field: string) => {
  if (value == null || value === "" || !Number.isFinite(Number(value)) || Number(value) < 0)
    return fail(`${field} is missing or invalid. No transfer was saved.`);
  return Number(value);
};
const optionalNumber = (value: unknown) => value == null ? null : amount(value, "Per-unit value");
const normalName = (name: string) => name.trim().replace(/\s+/g, " ").toUpperCase();

/** Pure financial projection. Original corrections and retired trades remain in the source audit receipt. */
export function planStockPrivateInvestmentMove(context: Awaited<ReturnType<typeof loadDatedStockContext>>,
  holdingId: string, today: string) {
  const holding = context.current.find(h => h.id === holdingId);
  if (!holding || !canMoveStockToPrivateInvestment(holding.companyName))
    return fail("Open the current individual Jagruti Rehab Centre holding to review its transfer.");
  if (holding.workingHistoryIssue) return fail(holding.workingHistoryIssue);
  const quantity = amount(holding.quantity, "Quantity");
  if (quantity <= 0) return fail("An empty or removed holding cannot be transferred.");
  const currency = String(holding.currency || "").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return fail("The holding currency is invalid.");
  const purchaseValue = amount(holding.purchaseValue, "Purchase value");
  const currentValue = amount(holding.currentValue, "Current valuation");
  const purchaseDate = holding.purchaseDate ? assetDateToIso(holding.purchaseDate) : null;
  if (holding.purchaseDate && (!purchaseDate || purchaseDate > today))
    return fail("The saved purchase date is invalid. Correct that date before moving.");
  const mark = stockHoldingValuation({ holding, currency, snapshotDate: holding.snapshotDate });
  if (!mark.date || mark.date > today) return fail("The saved valuation date is missing or invalid.");
  const report = buildDirectEquityCompleteHistory({
    holdings: [holding], ledgerRows: context.prepared,
    entityNames: context.entityNames, terminalDate: today, includeWorkingHistory: true,
  });
  const security = report.currencies.flatMap(c => c.securities)
    .find(s => s.securityKey === `holding:${holdingId}` && s.entityId === (holding.entityId || null));
  if (!security?.workingHistory) return fail("The exact source history could not be identified.");
  if (security.workingHistory.issues.length) return fail(security.workingHistory.issues.join(" "));
  if (security.workingHistory.performanceEvidenceIssues?.length)
    return fail("Linked transaction evidence has an invalid date or cash amount. No history was omitted.");
  const sourceRows = new Map(context.prepared.map(row => [row.id, row]));
  const types: Record<string, string> = {
    BUY: "INVESTMENT", SUBSCRIPTION: "INVESTMENT", SELL: "WITHDRAWAL", REDEMPTION: "WITHDRAWAL",
    DIVIDEND: "DIVIDEND", INTEREST: "INTEREST",
  };
  const flows = security.workingHistory.events.filter(e => !e.id.startsWith("saved-purchase:")).map(event => {
    if (!types[event.action] || !assetDateToIso(event.date) || event.date > today ||
      !Number.isFinite(event.amount) || event.amount <= 0)
      return fail("A linked transaction cannot be represented safely in Private Investments. No partial history will be moved.");
    const row = sourceRows.get(event.id) as (typeof context.prepared[number] & {
      grossAmount?: number | null; withholdingTax?: number | null;
    }) | undefined;
    const income = event.action === "DIVIDEND" || event.action === "INTEREST";
    if (income && (row?.grossAmount == null || row?.withholdingTax == null ||
      Math.abs(Number(row.grossAmount) - Number(row.withholdingTax) - event.amount) > 0.01))
      return fail("Income needs its recorded gross amount and withholding tax before it can be moved without assumptions.");
    return {
      date: event.date, amount: event.amount.toFixed(2), type: types[event.action],
      grossAmount: income ? Number(row!.grossAmount).toFixed(2) : null,
      withholdingTax: income ? Number(row!.withholdingTax).toFixed(2) : null,
      sourceTransactionId: event.id,
    };
  });
  // Only exact saved position lineage, never same-name guesses across owners/books.
  const root = holding.positionId || holding.id;
  const lineage = (context.lineageHoldings || []).filter(h =>
    h.portfolioId === holding.portfolioId && (h.entityId || null) === (holding.entityId || null) &&
    h.currency === currency && (h.id === holding.id || h.id === root || h.positionId === root));
  const byDate = new Map<string, { date: string; amount: string; sourceHoldingId: string }>();
  for (const row of [...lineage, holding]) {
    const valuation = stockHoldingValuation({ holding: row, currency, snapshotDate: row.snapshotDate });
    if (!valuation.date || valuation.date > today)
      return fail("A linked saved valuation has an invalid date. No partial history will be moved.");
    const value = amount(valuation.value, "Saved valuation").toFixed(2);
    const existing = byDate.get(valuation.date);
    if (existing && existing.amount !== value)
      return fail(`Conflicting saved valuations exist on ${valuation.date}. No transfer was saved.`);
    byDate.set(valuation.date, { date: valuation.date, amount: value, sourceHoldingId: row.id });
  }
  const valuations = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  const details = {
    holdingId, name: holding.companyName, entityId: holding.entityId || null,
    entityName: context.entityNames[holding.entityId || ""] || "Unassigned",
    currency, quantity, avgCost: optionalNumber(holding.avgCost), marketPrice: optionalNumber(holding.marketPrice),
    purchaseValue, currentValue, purchaseDate, valuationDate: mark.date,
    cashFlowCount: flows.length, valuationCount: valuations.length,
  };
  const reviewToken = createHash("sha256").update(JSON.stringify({
    details, holding, flows, valuations, lineage,
    // Review also binds corrections/reversals and broker reconciliation evidence.
    prepared: context.prepared.filter(row => security.corporateActionHoldingIds?.includes(row.appliedHoldingId || "") ||
      security.workingHistory!.events.some(event => event.id === row.id)),
  })).digest("hex");
  return { holding, flows, valuations, preview: { ...details, reviewToken } satisfies StockPrivateInvestmentMovePreview };
}

export async function previewStockPrivateInvestmentMove(tx: DbClient, tenantId: string, id: string, today: string) {
  const context = await loadDatedStockContext(tx, tenantId, () => true);
  // Historical source rows need the same effective corrections as the current
  // position; raw statement values must not contradict their own correction.
  context.lineageHoldings = await overlayHoldingRows(tx, tenantId, "equity_holding", context.lineageHoldings);
  return planStockPrivateInvestmentMove(context, id, today);
}

/** Caller supplies a tenant transaction: destination, native history and source archival commit together. */
export async function moveStockToPrivateInvestment(tx: DbClient, tenantId: string, userId: string,
  id: string, reviewToken: string, today: string) {
  // Same locks/order as private register mutations and portfolio writes.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`private-investments:${tenantId}`}))`);
  const initial = await previewStockPrivateInvestmentMove(tx, tenantId, id, today);
  await acquirePortfolioWriteLock(tx, tenantId, initial.holding.portfolioId);
  const plan = await previewStockPrivateInvestmentMove(tx, tenantId, id, today);
  if (plan.preview.reviewToken !== reviewToken) return fail("The source changed after review. Close and reopen the transfer to review the latest values.");
  const existing = await tx.select().from(privateInvestments).where(eq(privateInvestments.tenantId, tenantId));
  if (existing.some(row => (row.entityId || null) === plan.preview.entityId &&
    normalName(row.companyName) === normalName(plan.preview.name)))
    return fail("This owner already has a matching Private Investments entry. Nothing was moved or duplicated.");
  const history = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, "equity_holding"),
    eq(holdingCorrections.holdingId, id))).orderBy(holdingCorrections.version);
  const destinationId = randomUUID();
  const p = plan.preview;
  await tx.insert(privateInvestments).values({
    id: destinationId, tenantId, userId, entityId: p.entityId, companyName: p.name,
    sector: plan.holding.sector, instrumentType: "Equity", source: "STOCK_TRANSFER",
    investmentDate: p.purchaseDate, quantity: p.quantity, avgCost: p.avgCost, marketPrice: p.marketPrice,
    amountInvested: p.purchaseValue, currentValuation: p.currentValue, currency: p.currency, status: "Active",
    irr: typeof plan.holding.irr === "number" && Number.isFinite(plan.holding.irr) ? plan.holding.irr : null,
    notes: [plan.holding.description, `Moved from Direct Stocks. Source holding: ${id}. Original statements, corrections and retired transaction evidence are retained in the linked source transfer receipt. No sale or new purchase was created.`].filter(Boolean).join("\n"),
  });
  for (const flow of plan.flows) {
    await tx.insert(manualAssetCashFlows).values({
      tenantId, assetClass: "PRIVATE_INVESTMENT", assetId: destinationId, entityId: p.entityId,
      currency: p.currency, date: flow.date, amount: flow.amount, type: flow.type,
      grossAmount: flow.grossAmount, withholdingTax: flow.withholdingTax,
      sourceType: "IMPORT", entryKind: "ORIGINAL", actorUserId: userId,
      evidenceReference: `stock-transfer:${id}:transaction:${flow.sourceTransactionId}`,
      description: "Transferred effective recorded cash flow; original correction/reversal chain remains in source audit evidence.",
    });
  }
  for (const valuation of plan.valuations) {
    await tx.insert(assetValuationObservations).values({
      tenantId, assetClass: "PRIVATE_INVESTMENT", assetId: destinationId, assetName: p.name,
      entityId: p.entityId, currency: p.currency, valuationDate: valuation.date, amount: valuation.amount,
      externalInflows: "0", externalOutflows: "0", sourceType: "IMPORT", entryKind: "ORIGINAL",
      actorUserId: userId, evidenceReference: `stock-transfer:${id}:holding:${valuation.sourceHoldingId}`,
      sourceFingerprint: `stock-private-transfer:${id}:${valuation.date}`,
      evidenceMetadata: { sourceHoldingId: id, sourcePortfolioId: plan.holding.portfolioId, reviewToken },
    });
  }
  await removeDirectStockHolding(tx, tenantId, userId, id, {
    expectedVersion: history.at(-1)?.version || 0, expectedQuantity: p.quantity,
    expectedEntityId: p.entityId, expectedName: p.name,
  }, { privateInvestmentId: destinationId });
  return { id: destinationId, sourceHoldingId: id, name: p.name };
}

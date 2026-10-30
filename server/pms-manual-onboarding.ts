import { and, eq, sql } from "drizzle-orm";
import { entities, portfolios, snapshots, pmsCashFlows } from "@shared/schema";
import { storage, type DbClient } from "./storage";
import { buildPmsFundGroupKey } from "./pms-cash-flow-xirr";

const invalid = (message: string, status = 400) => Object.assign(new Error(message), { status });

export function validatePmsOpening(input: { amount?: unknown; date?: unknown }) {
  const amount = typeof input.amount === "string" || typeof input.amount === "number" ? Number(input.amount) : NaN;
  const date = typeof input.date === "string" ? input.date.trim() : "";
  if (!Number.isFinite(amount) || amount <= 0 || amount > Number.MAX_SAFE_INTEGER) {
    throw invalid("Initial contribution must be a positive amount.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T00:00:00Z`)) ||
      new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date ||
      date > new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })) {
    throw invalid("Contribution date must be a valid date that is not in the future.");
  }
  return { amount, date };
}

export async function lockManualPmsGroup(tx: DbClient, tenantId: string, portfolio: { name: string; entityId?: string | null; currency?: string | null }) {
  const key = [portfolio.name.trim().toUpperCase(), portfolio.entityId || "", (portfolio.currency || "INR").toUpperCase()].join("|");
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${tenantId}:pms-statement:${key}`}, 0))`);
}

/** Call only inside the tenant transaction; failure rolls back all three records. */
export async function recordPmsOpening(tx: DbClient, portfolio: typeof portfolios.$inferSelect, userId: string, input: { amount: number; date: string }) {
  const { amount, date } = validatePmsOpening(input);
  await lockManualPmsGroup(tx, portfolio.tenantId!, portfolio);
  const [current] = await tx.select().from(portfolios).where(and(
    eq(portfolios.id, portfolio.id), eq(portfolios.tenantId, portfolio.tenantId!),
  )).for("update");
  if (!current || current.entityId !== portfolio.entityId || current.currency !== portfolio.currency || current.name !== portfolio.name) {
    throw invalid("The fund changed while you were entering the contribution. Refresh before saving.", 409);
  }
  const priorSnapshots = await tx.select({ id: snapshots.id }).from(snapshots).where(eq(snapshots.portfolioId, portfolio.id)).limit(1);
  const priorFlows = await tx.select({ id: pmsCashFlows.id }).from(pmsCashFlows).where(and(
    eq(pmsCashFlows.portfolioId, portfolio.id), eq(pmsCashFlows.tenantId, portfolio.tenantId!),
  )).limit(1);
  if (priorSnapshots.length || priorFlows.length) throw invalid("This fund already has financial history. Refresh and use its existing contribution or statement history instead.", 409);
  const snapshot = await storage.createSnapshot({
    portfolioId: portfolio.id, asOfDate: date, sourceName: "Manual PMS corpus", totalValue: amount,
  }, tx);
  const holding = await storage.createHolding({
    snapshotId: snapshot.id, entityId: portfolio.entityId || null,
    companyName: portfolio.name, market: portfolio.market || "India", currency: portfolio.currency || "INR",
    quantity: 1, avgCost: amount, purchaseValue: amount, marketPrice: amount, currentValue: amount,
    gainValue: null, gainPct: null, irr: null, purchaseDate: date,
    needsReview: false, rawHoldingText: portfolio.name,
    rawRowJson: { source: "manual-pms-corpus", isPmsMandate: true, initialContribution: true, asOfDate: date, irr: null,
      pmsCapital: { basis: "confirmed_initial", initialInvestment: amount, investedCapital: amount } },
  }, tx);
  const [flow] = await tx.insert(pmsCashFlows).values({
    portfolioId: portfolio.id, tenantId: portfolio.tenantId!, entityId: portfolio.entityId || null,
    date, amount, type: "INVESTMENT", description: "Initial PMS contribution",
    currency: portfolio.currency || "INR", fundGroupKey: buildPmsFundGroupKey(portfolio),
    sourceType: "MANUAL", evidenceReference: "Manual PMS opening contribution", actorUserId: userId,
  }).returning();
  await storage.updatePortfolio(portfolio.id, { purchaseDate: date }, tx);
  return { snapshot, holding, flow };
}

export async function createManualPms(tx: DbClient, tenantId: string, userId: string, input: Record<string, unknown>) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const entityId = typeof input.entityId === "string" ? input.entityId : "";
  const currency = typeof input.currency === "string" ? input.currency.trim().toUpperCase() : "INR";
  if (!name || !entityId || !/^[A-Z]{3}$/.test(currency)) throw invalid("Enter the PMS name, investing entity and currency.");
  const owner = await tx.select({ id: entities.id }).from(entities).where(and(eq(entities.id, entityId), eq(entities.tenantId, tenantId)));
  if (!owner.length) throw invalid("Invalid investing entity for this workspace.");
  const opening = input.initialContribution == null ? null
    : validatePmsOpening(input.initialContribution as { amount?: unknown; date?: unknown });
  await lockManualPmsGroup(tx, tenantId, { name, entityId, currency });
  const existing = await tx.select().from(portfolios).where(and(eq(portfolios.tenantId, tenantId), eq(portfolios.type, "PMS"), eq(portfolios.entityId, entityId)));
  if (existing.some(p => buildPmsFundGroupKey(p) === buildPmsFundGroupKey({ name, entityId, currency }))) {
    throw invalid("This PMS already exists for the investing entity. Open the saved fund to add its contribution; do not create it again.", 409);
  }
  const portfolio = await storage.createPortfolio({
    name, entityId, currency, type: "PMS", tenantId, userId,
    market: typeof input.market === "string" ? input.market : "India",
    manager: typeof input.manager === "string" ? input.manager : null,
    description: typeof input.description === "string" ? input.description : null,
    purchaseDate: opening?.date || null,
  }, tx);
  if (opening) await recordPmsOpening(tx, portfolio, userId, opening);
  return portfolio;
}

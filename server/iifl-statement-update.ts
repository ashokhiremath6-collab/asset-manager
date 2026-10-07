import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { equityLineHoldings, holdingCorrections, assetValuationObservations } from "@shared/schema";
import { iiflStatementNameKey, iiflStatementOwnerKey, iiflStatementReviewKey } from "@shared/iifl-statement-update";
import { storage } from "./storage";
import { overlayHoldingRows, createIiflOwnershipCorrectionStore } from "./holding-corrections";
import { acquireManualAssetWriteLock } from "./manual-asset-write-lock";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { IIFL_BROKER_CASH_TARGET, IIFL_NEW_CASH_REVIEW_KEY, isIiflBrokerCash } from "@shared/iifl-statement-update";

export const iiflStatementUpdateRowsSchema = z.array(z.object({
  targetHoldingId: z.string().min(1).max(200),
  reviewKey: z.string().min(1).max(50000),
  name: z.string().min(1).max(1000),
  entityName: z.string().max(500).nullable(),
  currentValue: z.number().finite().gt(-1e13).lt(1e13),
  asOfDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  duplicates: z.array(z.object({ holdingId: z.string().min(1).max(200),
    reviewKey: z.string().min(1).max(50000) })).max(100).optional(),
})).min(1).max(100);

export class IiflStatementUpdateError extends Error {
  status = 409;
}

type Position = Record<string, any>;
export type IiflStatementUpdateRow = {
  targetHoldingId: string;
  reviewKey: string;
  name: string;
  entityName: string | null;
  currentValue: number;
  asOfDate: string;
  duplicates?: Array<{ holdingId: string; reviewKey: string }>;
};

/** Build the entire batch before any write. No purchases or contributions are created. */
export function planIiflStatementUpdates(
  tenantId: string, rows: IiflStatementUpdateRow[], holdings: Position[],
  today: string,
): Array<{ before: Position; changes: Position; retired: Position[]; row: IiflStatementUpdateRow }> {
  if (!rows.length || rows.length > 100) throw new IiflStatementUpdateError("Choose between 1 and 100 existing investments to update.");
  const used = new Set<string>();
  const cashOwners = new Set<string>();
  return rows.map(row => {
    const cash = isIiflBrokerCash(row.name);
    if (cash) {
      const owner = iiflStatementOwnerKey(row.entityName);
      if (cashOwners.has(owner)) throw new IiflStatementUpdateError("Review only one broker cash balance per owner.");
      cashOwners.add(owner);
    }
    const validDate = typeof row.asOfDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.asOfDate) &&
      Number.isFinite(Date.parse(row.asOfDate)) && new Date(row.asOfDate).toISOString().slice(0, 10) === row.asOfDate;
    if (!validDate || row.asOfDate > today || typeof row.currentValue !== "number" ||
        !Number.isFinite(row.currentValue) || (!cash && row.currentValue < 0) ||
        Math.abs(row.currentValue) >= 1e13 ||
        Math.abs(row.currentValue * 100 - Math.round(row.currentValue * 100)) > 0.005 ||
        typeof row.name !== "string" || !row.name.trim()) {
      throw new IiflStatementUpdateError("Every update needs a readable name and valid, non-future date. Only broker cash may have a negative balance.");
    }
    const get = (id: string, key: string): Position => {
      if (!id || used.has(id)) throw new IiflStatementUpdateError("Select each existing investment or duplicate only once.");
      const holding = holdings.find(h => h.id === id && h.tenantId === tenantId && h.bucket === "IIFL");
      if (!holding || holding.rawRowJson?.iiflStatementSupersededBy ||
          iiflStatementOwnerKey(holding.entityName) !== iiflStatementOwnerKey(row.entityName)) {
        throw new IiflStatementUpdateError("The selected investment must belong to the reviewed owner in this workspace's IIFL book.");
      }
      if (iiflStatementReviewKey(holding as any) !== key) {
        throw new IiflStatementUpdateError("An investment changed during review. Reopen the statement and review its latest values.");
      }
      used.add(id);
      return holding;
    };
    const before = get(row.targetHoldingId, row.reviewKey);
    if (cash !== isIiflBrokerCash(before.name)) {
      throw new IiflStatementUpdateError("Broker cash must update a broker cash record, never an investment or bank account.");
    }
    const priorDate = before.rawRowJson?.asOfDate;
    if (typeof priorDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(priorDate) && row.asOfDate < priorDate) {
      throw new IiflStatementUpdateError("An older statement cannot replace a newer valuation. Use Historical statements instead.");
    }
    const retired = (row.duplicates ?? []).map(duplicate => {
      const holding = get(duplicate.holdingId, duplicate.reviewKey);
      if (holding.source !== "IIFL Statement" ||
          typeof holding.currentValue !== "number" || !Number.isFinite(holding.currentValue) ||
          iiflStatementNameKey(holding.name) !== iiflStatementNameKey(row.name) ||
          Math.abs(holding.currentValue - row.currentValue) > 1) {
        throw new IiflStatementUpdateError("Only explicitly reviewed copies of this statement position can be archived as duplicates.");
      }
      return holding;
    });
    if (!cash && before.quantity === 0 && row.currentValue !== 0) {
      throw new IiflStatementUpdateError("A zero-unit investment cannot receive a non-zero value. Review its position history first.");
    }
    return {
      before, retired, row,
      changes: {
        currentValue: row.currentValue,
        // Legacy quantities can be whole-investment units. Do not copy a NAV
        // expressed in the statement's different unit basis into that holding.
        marketPrice: !cash && typeof before.quantity === "number" && before.quantity > 0
          ? row.currentValue / before.quantity : before.marketPrice,
        rawRowJson: { ...(before.rawRowJson ?? {}), asOfDate: row.asOfDate,
          iiflStatementValuation: { name: row.name, value: row.currentValue, date: row.asOfDate } },
      },
    };
  });
}

export async function updateIiflStatementValues(
  tx: any, tenantId: string, actorUserId: string, rows: IiflStatementUpdateRow[],
) {
  const store = createIiflOwnershipCorrectionStore(tx);
  await store.lockBook(tenantId);
  const owners = await store.getEntities(tenantId);
  for (const row of rows) {
    if (row.entityName !== null && owners.filter(entity =>
      iiflStatementOwnerKey(entity.name) === iiflStatementOwnerKey(row.entityName)).length !== 1) {
      throw new IiflStatementUpdateError("Choose a unique owner from this workspace before saving.");
    }
  }
  const sources = await storage.getEquityLineHoldings("IIFL", undefined, tenantId, tx);
  const effective = await overlayHoldingRows(tx, tenantId, "equity_line", sources);
  const newCashIds = new Set<string>();
  rows = rows.map(row => {
    if (row.targetHoldingId !== IIFL_BROKER_CASH_TARGET) return row;
    if (!isIiflBrokerCash(row.name) || row.reviewKey !== IIFL_NEW_CASH_REVIEW_KEY ||
        effective.some(holding => isIiflBrokerCash(holding.name) &&
          iiflStatementOwnerKey(holding.entityName) === iiflStatementOwnerKey(row.entityName))) {
      throw new IiflStatementUpdateError("Review the owner's latest broker cash record before saving. Cash cannot create an investment.");
    }
    const before = { id: randomUUID(), tenantId, userId: actorUserId, bucket: "IIFL",
      name: "Broker cash", entityName: row.entityName, source: "IIFL Statement Cash",
      quantity: null, purchaseValue: null, marketPrice: null, currentValue: 0, updatedAt: null,
      rawRowJson: { iiflBrokerCash: true } };
    effective.push(before as any);
    newCashIds.add(before.id);
    return { ...row, targetHoldingId: before.id, reviewKey: iiflStatementReviewKey(before) };
  });
  const ids = rows.flatMap(row => [row.targetHoldingId, ...(row.duplicates ?? []).map(d => d.holdingId)]);
  for (const id of [...new Set(ids)].sort()) {
    await store.lockHolding(tenantId, id);
    await acquireManualAssetWriteLock(tx, tenantId, "IIFL", id);
  }
  await tx.select({ id: equityLineHoldings.id }).from(equityLineHoldings).where(and(
    eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.bucket, "IIFL"),
    inArray(equityLineHoldings.id, ids),
  )).for("update");
  // Re-read existing rows after acquiring the same locks used by holding edits.
  const locked = await overlayHoldingRows(tx, tenantId, "equity_line",
    await storage.getEquityLineHoldings("IIFL", undefined, tenantId, tx));
  const reviewed = [...locked, ...effective.filter(row => newCashIds.has(row.id))];
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata",
    year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const plan = planIiflStatementUpdates(tenantId, rows, reviewed, today);

  // Validate linked history and dated marks for the whole batch before writing.
  for (const item of plan) {
    for (const duplicate of item.retired) {
      if (await store.hasBoundHistory(tenantId, duplicate.id)) {
        throw new IiflStatementUpdateError("A selected duplicate has financial history. It must be reconciled separately; no rows were changed.");
      }
    }
    // Signed broker balances are retained as dated cash evidence, not positive-only investment valuations.
    if (isIiflBrokerCash(item.row.name)) continue;
    const marks = await tx.select().from(assetValuationObservations).where(and(
      eq(assetValuationObservations.tenantId, tenantId), eq(assetValuationObservations.assetClass, "IIFL"),
      eq(assetValuationObservations.assetId, item.before.id),
    )).orderBy(desc(assetValuationObservations.valuationDate));
    if (marks.some((mark: any) => mark.valuationDate > item.row.asOfDate) ||
        marks.some((mark: any) => mark.valuationDate === item.row.asOfDate && Number(mark.amount) !== item.row.currentValue)) {
      throw new IiflStatementUpdateError("This statement conflicts with an existing dated valuation. Use the audited valuation correction flow; no rows were changed.");
    }
  }
  const append = async (before: Position, changes: Position, reason: string) => {
    const history = await store.getCorrections(tenantId, before.id);
    await tx.insert(holdingCorrections).values({
      tenantId, holdingFamily: "equity_line", holdingId: before.id, correctionMode: "DIRECT",
      version: Math.max(0, ...history.map(h => h.version)) + 1,
      beforeValues: newCashIds.has(before.id) ? {} : before, afterValues: changes, reason, actorUserId,
    });
    if (newCashIds.has(before.id)) {
      const { updatedAt: _updatedAt, ...record } = before;
      await tx.insert(equityLineHoldings).values({ ...record, ...changes });
    } else await storage.updateEquityLineHolding(before.id, changes, tx);
  };
  let archived = 0, updated = 0;
  for (const item of plan) {
    const unchanged = item.before.currentValue === item.row.currentValue &&
      item.before.rawRowJson?.asOfDate === item.row.asOfDate;
    if (!unchanged) {
      await append(item.before, item.changes, "Reviewed IIFL statement valuation update; original investment and capital history retained.");
      updated++;
    }
    for (const duplicate of item.retired) {
      await append(duplicate, {
        rawRowJson: { ...(duplicate.rawRowJson ?? {}), iiflStatementSupersededBy: item.before.id },
      }, "Reviewed duplicate statement upload archived; no sale, withdrawal or contribution recorded.");
      archived++;
    }
    if (isIiflBrokerCash(item.row.name)) continue;
    const [mark] = await tx.select({ id: assetValuationObservations.id }).from(assetValuationObservations).where(and(
      eq(assetValuationObservations.tenantId, tenantId), eq(assetValuationObservations.assetClass, "IIFL"),
      eq(assetValuationObservations.assetId, item.before.id),
      eq(assetValuationObservations.valuationDate, item.row.asOfDate),
    )).limit(1);
    if (!mark) {
      const owner = owners
        .find(entity => iiflStatementOwnerKey(entity.name) === iiflStatementOwnerKey(item.before.entityName));
      await tx.insert(assetValuationObservations).values({
        tenantId, entityId: owner?.id ?? null, assetClass: "IIFL", assetId: item.before.id,
        assetName: item.before.name, valuationDate: item.row.asOfDate, amount: item.row.currentValue.toFixed(2),
        currency: "INR", sourceType: "STATEMENT", evidenceReference: "IIFL statement value update",
        evidenceMetadata: { statementName: item.row.name }, actorUserId,
      });
    }
  }
  return { updated, archived, imported: 0,
    ...(newCashIds.size ? { cashBalancesRecorded: newCashIds.size } : {}) };
}

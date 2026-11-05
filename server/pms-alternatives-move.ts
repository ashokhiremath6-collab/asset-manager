import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { auditLogs, entities, pmsCashFlows, portfolios, snapshots, statementAttachments } from "@shared/schema";
import { buildPmsFundGroupKey } from "./pms-cash-flow-xirr";
import type { TenantDbTx } from "./tenantContext";
import { assetDateToIso } from "@shared/asset-date";

export class PmsMoveError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

/** Classification changes in place: all existing IDs, corrections and document links survive. */
export function planPmsAlternativesMove(source: any, all: any[], marks: any[], flows: any[], attachments: any[]) {
  if (!source || source.type !== "PMS") throw new PmsMoveError("This investment is no longer in PMS. Refresh before continuing.");
  const key = buildPmsFundGroupKey(source);
  const group = all.filter(p => p.type === "PMS" && buildPmsFundGroupKey(p) === key);
  if (all.some(p => p.type === "ALTERNATIVES" && buildPmsFundGroupKey(p) === key))
    throw new PmsMoveError("An Alternatives investment with this name, owner and currency already exists. Moving would risk a duplicate; review the existing entry first.");
  const ids = new Set(group.map(p => p.id));
  const dated = marks.filter(s => ids.has(s.portfolioId));
  const cash = flows.filter(f => ids.has(f.portfolioId));
  const snapshotIds = new Set(dated.map(s => s.id));
  const files = attachments.filter(a => snapshotIds.has(a.snapshotId));
  const sorted = [...dated].sort((a, b) =>
    (assetDateToIso(b.asOfDate) || "").localeCompare(assetDateToIso(a.asOfDate) || "") ||
    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const latest = sorted[0];
  const stable = (rows: any[]) => [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const reviewVersion = createHash("sha256").update(JSON.stringify({
    group: stable(group), marks: stable(dated), flows: stable(cash), attachments: stable(files),
  })).digest("hex");
  return {
    ids: [...ids], reviewVersion, name: source.name, currency: source.currency || "INR",
    portfolioCount: group.length, snapshotCount: dated.length, cashFlowCount: cash.length,
    documentCount: files.length, latestValue: latest?.totalValue ?? null,
    latestDate: latest?.asOfDate ?? null,
  };
}

export async function reviewOrMovePms(tx: TenantDbTx, input: {
  tenantId: string; userId: string; id: string; reviewVersion?: string;
}) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`pms-alternatives-move:${input.tenantId}`}))`);
  const [initial] = await tx.select().from(portfolios).where(and(
    eq(portfolios.tenantId, input.tenantId), eq(portfolios.id, input.id)));
  if (!initial) throw new PmsMoveError("Investment not found in this workspace.", 404);
  const key = buildPmsFundGroupKey(initial);
  // Same lock used by PMS statement saves; a reviewed history cannot change halfway through a move.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${input.tenantId}:pms-statement:${key}`}, 0))`);
  const all = await tx.select().from(portfolios).where(eq(portfolios.tenantId, input.tenantId)).for("update");
  const source = all.find(p => p.id === input.id);
  if (!source) throw new PmsMoveError("Investment not found in this workspace.", 404);
  if (source.type !== "PMS") throw new PmsMoveError("This investment is no longer in PMS. Refresh before continuing.");
  const ids = all.filter(p => p.type === "PMS" && buildPmsFundGroupKey(p) === key).map(p => p.id);
  const marks = await tx.select().from(snapshots).where(inArray(snapshots.portfolioId, ids)).for("update");
  const cash = await tx.select().from(pmsCashFlows).where(and(
    eq(pmsCashFlows.tenantId, input.tenantId), inArray(pmsCashFlows.portfolioId, ids))).for("update");
  const files = marks.length ? await tx.select({
    id: statementAttachments.id, snapshotId: statementAttachments.snapshotId,
    fileName: statementAttachments.fileName, mimeType: statementAttachments.mimeType,
    createdAt: statementAttachments.createdAt,
  }).from(statementAttachments)
    .where(inArray(statementAttachments.snapshotId, marks.map(m => m.id))) : [];
  const plan = planPmsAlternativesMove(source, all, marks, cash, files);
  const [owner] = source.entityId ? await tx.select().from(entities).where(and(
    eq(entities.tenantId, input.tenantId), eq(entities.id, source.entityId))) : [];
  if (input.reviewVersion !== undefined) {
    if (input.reviewVersion !== plan.reviewVersion)
      throw new PmsMoveError("This investment changed after the review. Reload the review before moving it.");
    // No financial row, snapshot, document, correction or flow is copied, rewritten or deleted.
    await tx.update(portfolios).set({ type: "ALTERNATIVES", category: "Other" })
      .where(and(eq(portfolios.tenantId, input.tenantId), inArray(portfolios.id, plan.ids), eq(portfolios.type, "PMS")));
    await tx.insert(auditLogs).values({
      tenantId: input.tenantId, actorUserId: input.userId,
      action: "SERVER_WRITE_RECEIPT", entityType: "pms_to_alternatives", entityId: source.id,
      oldValues: { portfolios: all.filter(p => plan.ids.includes(p.id)) },
      newValues: { operation: "Move PMS to Alternatives", method: "POST",
        route: `/api/pms/${source.id}/move-to-alternatives`,
        recordId: source.id, portfolioIds: plan.ids,
        type: "ALTERNATIVES", category: "Other", name: source.name, entityId: source.entityId,
        currency: plan.currency, reviewVersion: plan.reviewVersion,
        snapshotCount: plan.snapshotCount, cashFlowCount: plan.cashFlowCount, documentCount: plan.documentCount,
        classificationOnly: true, historyPreserved: true },
    });
  }
  return { ...plan, entityName: owner?.name ?? null };
}

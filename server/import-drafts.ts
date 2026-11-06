import crypto from "node:crypto";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { entities, importDrafts, portfolios } from "@shared/schema";

export type ImportDraft = typeof importDrafts.$inferSelect;
const fail = (message: string, statusCode = 409): never => {
  throw Object.assign(new Error(message), { statusCode });
};
export const draftVersion = z.number().int().positive();
export const draftReviewSchema = z.object({
  portfolioId: z.string().max(100).nullable().optional(),
  name: z.string().max(300).optional(),
  entityId: z.string().max(100).nullable().optional(),
  asOfDate: z.string().max(10).optional(),
  currentValue: z.number().finite().nonnegative().nullable().optional(),
  irrPct: z.number().finite().nullable().optional(),
  invested: z.number().finite().nonnegative().nullable().optional(),
  rSI: z.number().finite().nullable().optional(),
});
export function publicDraft(row: ImportDraft) {
  const { fileData, ...metadata } = row;
  return metadata;
}
export async function getImportDraft(tx: any, tenantId: string, id: string, lock = false): Promise<ImportDraft> {
  const query = tx.select().from(importDrafts).where(and(eq(importDrafts.tenantId, tenantId), eq(importDrafts.id, id)));
  const [row] = lock ? await query.for("update") : await query;
  if (!row) fail("Draft not found in this workspace.", 404);
  return row;
}
export async function listImportDrafts(tx: any, tenantId: string, kind?: string, portfolioId?: string): Promise<Array<Pick<ImportDraft,
  "id" | "kind" | "portfolioId" | "fileName" | "status" | "version" | "issues" | "createdAt" | "updatedAt" | "appliedResult">>> {
  const filters = [eq(importDrafts.tenantId, tenantId)];
  if (kind) filters.push(eq(importDrafts.kind, kind));
  if (portfolioId) filters.push(eq(importDrafts.portfolioId, portfolioId));
  // Do not select document bytes just to render the inbox.
  return tx.select({
    id: importDrafts.id, kind: importDrafts.kind, portfolioId: importDrafts.portfolioId,
    fileName: importDrafts.fileName, status: importDrafts.status, version: importDrafts.version,
    issues: importDrafts.issues, createdAt: importDrafts.createdAt, updatedAt: importDrafts.updatedAt,
    appliedResult: importDrafts.appliedResult,
  }).from(importDrafts).where(and(...filters)).orderBy(desc(importDrafts.updatedAt)).limit(100);
}
export async function createImportDraft(tx: any, args: {
  tenantId: string; userId: string; kind: string; portfolioId?: string | null;
  fileName: string; mimeType: string; fileData: Buffer;
}): Promise<ImportDraft> {
  if (!args.fileData.length || args.fileData.length > 25 * 1024 * 1024) fail("Upload a non-empty report up to 25 MB.", 400);
  if (args.portfolioId) {
    const [portfolio] = await tx.select().from(portfolios).where(and(eq(portfolios.id, args.portfolioId), eq(portfolios.tenantId, args.tenantId)));
    if (!portfolio || (["PMS", "ALTERNATIVES"].includes(args.kind) && portfolio.type !== args.kind))
      fail("Select an investment of the matching type in this workspace.", 404);
  }
  if (args.kind === "ALTERNATIVES" && !args.portfolioId) fail("Select the existing Alternative investment first.", 422);
  const fileHash = crypto.createHash("sha256").update(args.fileData).digest("hex");
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`import-draft:${args.tenantId}:${args.kind}:${args.portfolioId || ""}:${fileHash}`}, 0))`);
  const [existing] = await tx.select().from(importDrafts).where(and(
    eq(importDrafts.tenantId, args.tenantId), eq(importDrafts.kind, args.kind), eq(importDrafts.fileHash, fileHash),
    args.portfolioId ? eq(importDrafts.portfolioId, args.portfolioId) : isNull(importDrafts.portfolioId),
  ));
  if (existing) return existing;
  const [row] = await tx.insert(importDrafts).values({
    tenantId: args.tenantId, createdByUserId: args.userId, kind: args.kind,
    portfolioId: args.portfolioId || null, fileName: args.fileName.slice(0, 300),
    mimeType: args.mimeType, fileHash, fileData: args.fileData,
    audit: [{ action: "uploaded", actorId: args.userId, at: new Date().toISOString() }],
  }).returning();
  return row;
}
export function assertDraftVersion(row: ImportDraft, version: number) {
  if (row.version !== version) fail("This draft changed. Refresh it and review the latest version; no financial save was replayed.");
  if (row.status === "APPLIED") fail("This draft was already applied. Open its saved result rather than importing it again.");
}
export async function updateImportDraft(tx: any, row: ImportDraft, userId: string, action: string,
  values: Partial<Pick<ImportDraft, "parsed" | "review" | "issues" | "status" | "appliedResult">>) {
  const [next] = await tx.update(importDrafts).set({
    ...values, version: row.version + 1, updatedAt: new Date(),
    audit: [...row.audit, { action, actorId: userId, at: new Date().toISOString(),
      version: row.version + 1, ...(action === "review_accepted" ? { review: values.review, issues: values.issues } : {}) }],
  }).where(and(eq(importDrafts.id, row.id), eq(importDrafts.tenantId, row.tenantId), eq(importDrafts.version, row.version))).returning();
  if (!next) fail("This draft changed. Refresh before continuing.");
  return next as ImportDraft;
}
export function reviewIssues(row: ImportDraft, review: z.infer<typeof draftReviewSchema>): string[] {
  const issues = [...row.issues];
  if (row.parsed?.asOfDate && review.asOfDate && row.parsed.asOfDate !== review.asOfDate)
    issues.push(`Statement date changed from ${row.parsed.asOfDate} to ${review.asOfDate}.`);
  if (row.parsed?.currentValue != null && review.currentValue != null && Number(row.parsed.currentValue) !== review.currentValue)
    issues.push(`Printed/extracted closing value ${row.parsed.currentValue}; user-entered closing value ${review.currentValue}.`);
  if (!row.parsed?.capitalEvidence)
    issues.push("Automatic reading did not establish complete figures. These are user-confirmed summary values, not independently verified. Existing capital and cash-flow history will be preserved.");
  return [...new Set(issues)];
}
export async function validateDraftReview(tx: any, row: ImportDraft, review: z.infer<typeof draftReviewSchema>) {
  if (!review.asOfDate || !/^\d{4}-\d{2}-\d{2}$/.test(review.asOfDate) ||
      !Number.isFinite(Date.parse(`${review.asOfDate}T00:00:00Z`)) ||
      new Date(`${review.asOfDate}T00:00:00Z`).toISOString().slice(0, 10) !== review.asOfDate)
    fail("Enter the statement's valid closing date before confirming.", 422);
  if (typeof review.currentValue !== "number" || !Number.isFinite(review.currentValue) || review.currentValue < 0)
    fail("Enter the printed closing value (zero is allowed) before confirming.", 422);
  if (row.portfolioId && review.portfolioId !== row.portfolioId) fail("This source belongs to the selected portfolio. Do not silently change its destination.", 422);
  if (review.portfolioId) {
    const [p] = await tx.select().from(portfolios).where(and(eq(portfolios.id, review.portfolioId), eq(portfolios.tenantId, row.tenantId)));
    if (!p || p.type !== row.kind) fail("Select an investment of the matching type in this workspace.", 422);
  } else {
    if (!review.name?.trim()) fail("Choose an existing PMS or enter the name of a new PMS.", 422);
    if (review.entityId) {
      const [owner] = await tx.select().from(entities).where(and(eq(entities.id, review.entityId), eq(entities.tenantId, row.tenantId)));
      if (!owner) fail("Choose an owner in this workspace.", 422);
    }
  }
}

/** Called inside the existing financial transaction, under a row lock. */
export async function assertImportDraftApplication(tx: any, args: {
  tenantId: string; body: any; portfolioId?: string; file?: Buffer;
}): Promise<ImportDraft | null> {
  if (!args.body.importDraftId) return null; // Existing legacy import paths still work.
  const row = await getImportDraft(tx, args.tenantId, String(args.body.importDraftId), true);
  assertDraftVersion(row, draftVersion.parse(Number(args.body.importDraftVersion)));
  if (!["PMS", "ALTERNATIVES"].includes(row.kind) || row.status !== "REVIEWED" || !row.review) fail("Review and explicitly confirm this draft before applying it.", 422);
  const review = row.review!;
  const hash = args.file && crypto.createHash("sha256").update(args.file).digest("hex");
  if (hash !== row.fileHash || (review.portfolioId || null) !== (args.portfolioId || null) ||
      review.asOfDate !== args.body.asOfDate || review.currentValue !== Number(args.body.currentValue) ||
      (review.irrPct ?? null) !== (args.body.irrPct == null || args.body.irrPct === "" ? null : Number(args.body.irrPct)) ||
      (args.body.capitalFlows && args.body.capitalFlows !== "[]") ||
      (!args.portfolioId && (review.name?.trim() !== String(args.body.name || "").trim() ||
        (review.entityId || null) !== (args.body.entityId || null))))
    fail("The source, destination or figures changed after draft review. Refresh and confirm the new values.");
  if (row.kind === "ALTERNATIVES" &&
      ((review.invested ?? null) !== (args.body.invested == null || args.body.invested === "" ? null : Number(args.body.invested)) ||
       (review.rSI ?? null) !== (args.body.rSI == null || args.body.rSI === "" ? null : Number(args.body.rSI))))
    fail("The investment cost or reported return changed after review. Confirm the new values.");
  return row;
}

/** Legacy dialogs still save through the established atomic PMS routes. */
export async function markLegacyImportDraftApplied(tx: any, args: {
  tenantId: string; userId: string; file?: Buffer; originalPortfolioId?: string;
  kind?: "PMS" | "ALTERNATIVES";
  result: Record<string, any>;
}) {
  if (!args.file) return;
  const fileHash = crypto.createHash("sha256").update(args.file).digest("hex");
  const matching = await tx.select().from(importDrafts).where(and(
    eq(importDrafts.tenantId, args.tenantId), eq(importDrafts.kind, args.kind || "PMS"), eq(importDrafts.fileHash, fileHash),
    args.originalPortfolioId ? eq(importDrafts.portfolioId, args.originalPortfolioId) : isNull(importDrafts.portfolioId),
  )).for("update");
  for (const row of matching) {
    if (row.status === "APPLIED") continue;
    await updateImportDraft(tx, row, args.userId, "applied_via_existing_review", {
      status: "APPLIED", appliedResult: args.result,
    });
  }
}

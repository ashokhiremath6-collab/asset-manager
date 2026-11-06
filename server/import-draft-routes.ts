import type { Express, Request, Response } from "express";
import multer from "multer";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { portfolios, snapshots, statementAttachments, aifAttachments } from "@shared/schema";
import { resolveActiveTenantId, checkTenantRole, withTenantDbContext } from "./tenantContext";
import { classifyPmsStatement, issuePmsStatementReceipt } from "./pms-statement-semantics";
import { retainPmsStatementSource } from "./pms-statement-upload";
import {
  assertDraftVersion, createImportDraft, draftReviewSchema, draftVersion, getImportDraft,
  listImportDrafts, publicDraft, reviewIssues, updateImportDraft, validateDraftReview,
} from "./import-drafts";

type Options = {
  userId(req: Request): string;
  unlock(req: Request, res: Response, tenantId: string): Promise<boolean>;
};
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 1 } });
export function registerImportDraftRoutes(app: Express, options: Options) {
  const context = async (req: Request, res: Response, write = false) => {
    const tenantId = await resolveActiveTenantId(req, res);
    if (!tenantId || (write && !await checkTenantRole(req, res, tenantId, "analyst"))) return null;
    return { tenantId, userId: options.userId(req) };
  };
  const error = (res: Response, err: any) => {
    if (res.headersSent) return;
    const status = err instanceof z.ZodError ? 400 : err.statusCode || 500;
    res.status(status).json({ message: status === 500 ? "The operation could not finish. Your saved source remains available; refresh the draft before retrying." : err.message });
  };
  app.get("/api/import-drafts", async (req, res) => {
    try {
      const ctx = await context(req, res); if (!ctx) return;
      const drafts = await withTenantDbContext(ctx.userId, ctx.tenantId, tx =>
        listImportDrafts(tx, ctx.tenantId, typeof req.query.kind === "string" ? req.query.kind : undefined,
          typeof req.query.portfolioId === "string" ? req.query.portfolioId : undefined));
      res.json({ drafts });
    } catch (err) { error(res, err); }
  });
  app.get("/api/alternatives/documents", async (req, res) => {
    try {
      const ctx = await context(req, res); if (!ctx) return;
      const documents = await withTenantDbContext(ctx.userId, ctx.tenantId, async tx => {
        const drafts = await listImportDrafts(tx, ctx.tenantId, "ALTERNATIVES");
        const parents = await tx.select({ id: portfolios.id, name: portfolios.name })
          .from(portfolios).where(and(eq(portfolios.tenantId, ctx.tenantId), eq(portfolios.type, "ALTERNATIVES")));
        const names = new Map(parents.map(p => [p.id, p.name]));
        const evidence = await tx.select({
          id: aifAttachments.id, portfolioId: aifAttachments.portfolioId,
          fileName: aifAttachments.fileName, createdAt: aifAttachments.createdAt,
        }).from(aifAttachments).innerJoin(portfolios, eq(portfolios.id, aifAttachments.portfolioId))
          .where(and(eq(aifAttachments.tenantId, ctx.tenantId), eq(portfolios.tenantId, ctx.tenantId), eq(portfolios.type, "ALTERNATIVES")));
        const statements = await tx.select({
          id: statementAttachments.id, portfolioId: snapshots.portfolioId,
          fileName: statementAttachments.fileName, valuationDate: snapshots.asOfDate,
          createdAt: statementAttachments.createdAt, snapshotId: snapshots.id,
        }).from(statementAttachments).innerJoin(snapshots, eq(snapshots.id, statementAttachments.snapshotId))
          .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId))
          .where(and(eq(portfolios.tenantId, ctx.tenantId), eq(portfolios.type, "ALTERNATIVES")));
        const applied = new Set(drafts.filter(d => d.status === "APPLIED").map(d => d.appliedResult?.snapshotId));
        return [
          ...drafts.filter(d => d.portfolioId && names.has(d.portfolioId)).map(d => ({
            id: d.id, draftId: d.id, portfolioId: d.portfolioId, portfolioName: names.get(d.portfolioId!),
            fileName: d.fileName, statusLabel: d.status === "APPLIED" ? "Valuation updated"
              : d.status === "SUPPORTING" ? "Saved as supporting document" : "Awaiting review",
            valuationDate: d.status === "APPLIED" ? d.appliedResult?.asOfDate || null : null,
            sourceUrl: `/api/import-drafts/${d.id}/source`, createdAt: d.createdAt,
          })),
          ...evidence.map(a => ({ ...a, id: `aif:${a.id}`, portfolioName: names.get(a.portfolioId),
            statusLabel: "Saved as supporting document", valuationDate: null, sourceUrl: `/api/aif/attachments/${a.id}` })),
          ...statements.filter(a => !applied.has(a.snapshotId)).map(a => ({ ...a, id: `statement:${a.id}`,
            portfolioName: a.portfolioId ? names.get(a.portfolioId) : null, statusLabel: "Valuation updated",
            sourceUrl: `/api/snapshots/${a.snapshotId}/attachment` })),
        ].sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      });
      res.setHeader("Cache-Control", "private, no-store");
      res.json({ documents });
    } catch (err) { error(res, err); }
  });
  app.post("/api/import-drafts", upload.single("file"), async (req, res) => {
    try {
      const ctx = await context(req, res, true); if (!ctx) return;
      if (!req.file) return res.status(400).json({ message: "Choose a report first." });
      if (!["PMS", "ALTERNATIVES"].includes(req.body.kind)) return res.status(422).json({ message: "Select a supported investment report." });
      const row = await withTenantDbContext(ctx.userId, ctx.tenantId, tx => createImportDraft(tx, {
        ...ctx, kind: req.body.kind, portfolioId: req.body.portfolioId || null,
        fileName: req.file!.originalname, mimeType: req.file!.mimetype, fileData: req.file!.buffer,
      }));
      res.status(201).json(publicDraft(row));
    } catch (err) { error(res, err); }
  });
  app.get("/api/import-drafts/:id/source", async (req, res) => {
    try {
      const ctx = await context(req, res); if (!ctx) return;
      const row = await withTenantDbContext(ctx.userId, ctx.tenantId, tx => getImportDraft(tx, ctx.tenantId, String(req.params.id)));
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Content-Type", row.mimeType);
      res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(row.fileName)}`);
      res.send(row.fileData);
    } catch (err) { error(res, err); }
  });
  app.get("/api/import-drafts/:id", async (req, res) => {
    try {
      const ctx = await context(req, res); if (!ctx) return;
      const row = await withTenantDbContext(ctx.userId, ctx.tenantId, tx => getImportDraft(tx, ctx.tenantId, String(req.params.id)));
      res.setHeader("Cache-Control", "private, no-store");
      res.json(publicDraft(row));
    } catch (err) { error(res, err); }
  });
  app.post("/api/import-drafts/:id/read", async (req, res) => {
    try {
      const ctx = await context(req, res, true); if (!ctx) return;
      const version = draftVersion.parse(req.body.version);
      const original = await withTenantDbContext(ctx.userId, ctx.tenantId, async tx => {
        const row = await getImportDraft(tx, ctx.tenantId, String(req.params.id), true);
        assertDraftVersion(row, version);
        if (!["PMS", "ALTERNATIVES"].includes(row.kind)) throw Object.assign(new Error("No reader is connected for this report yet."), { statusCode: 422 });
        if (row.status === "READING" && Date.now() - row.updatedAt.getTime() < 120_000)
          throw Object.assign(new Error("This report is still being read. Refresh its status; do not upload it again."), { statusCode: 409 });
        return updateImportDraft(tx, row, ctx.userId, "reading_started", { status: "READING" });
      });
      let parsed: any = null;
      let issues: string[] = [];
      let alreadyResponded = false;
      try {
        req.file = { buffer: original.fileData, originalname: original.fileName, mimetype: original.mimeType } as Express.Multer.File;
        retainPmsStatementSource(req.file);
        if (!await options.unlock(req, res, ctx.tenantId)) {
          alreadyResponded = true;
          issues = ["The original report is saved. Supply the correct PDF password to read it, or enter and review the summary figures manually."];
        } else {
          const expected = original.portfolioId ? await withTenantDbContext(ctx.userId, ctx.tenantId, async tx => {
            const [p] = await tx.select().from(portfolios).where(and(eq(portfolios.id, original.portfolioId!), eq(portfolios.tenantId, ctx.tenantId)));
            return p?.name;
          }) : undefined;
          const { parsePmsStatement } = await import("./screenshot-parser");
          parsed = original.kind === "ALTERNATIVES"
            ? await (await import("./alternative-statement-parser")).parseAlternativeStatement(req.file.buffer, original.mimeType, original.fileName, expected)
            : await parsePmsStatement(req.file.buffer, original.mimeType, original.fileName, expected);
          issues = Array.isArray(parsed.errors) ? parsed.errors : [];
          if (!parsed.asOfDate || parsed.currentValue == null)
            issues.push("The date or closing value needs your input. Review these essential fields against the original report before applying.");
        }
      } catch {
        issues = ["Automatic reading could not complete. Your original report is safely saved. Enter the closing date and value from the report, review the destination, and explicitly confirm the summary. No transactions will be invented."];
      }
      const next = await withTenantDbContext(ctx.userId, ctx.tenantId, async tx => {
        const current = await getImportDraft(tx, ctx.tenantId, original.id, true);
        if (current.version !== original.version) return current; // Never overwrite a later review with late parser output.
        return updateImportDraft(tx, current, ctx.userId, "reading_finished", {
          parsed, issues, status: issues.length ? "NEEDS_REVIEW" : "READY_FOR_REVIEW",
        });
      });
      if (!alreadyResponded) res.json(publicDraft(next));
    } catch (err) { error(res, err); }
  });
  app.patch("/api/import-drafts/:id", async (req, res) => {
    try {
      const ctx = await context(req, res, true); if (!ctx) return;
      const version = draftVersion.parse(req.body.version);
      const review = draftReviewSchema.parse(req.body.review);
      const accepted = req.body.acknowledgeWarnings === true;
      const next = await withTenantDbContext(ctx.userId, ctx.tenantId, async tx => {
        const row = await getImportDraft(tx, ctx.tenantId, String(req.params.id), true);
        assertDraftVersion(row, version);
        if (!["PMS", "ALTERNATIVES"].includes(row.kind)) throw Object.assign(new Error("This review editor does not support this document."), { statusCode: 422 });
        if (accepted) await validateDraftReview(tx, row, review);
        const issues = reviewIssues(row, review);
        return updateImportDraft(tx, row, ctx.userId, accepted ? "review_accepted" : "draft_edited", {
          review, issues, status: accepted ? "REVIEWED" : "NEEDS_REVIEW",
        });
      });
      res.json(publicDraft(next));
    } catch (err) { error(res, err); }
  });
  app.post("/api/import-drafts/:id/supporting", async (req, res) => {
    try {
      const ctx = await context(req, res, true); if (!ctx) return;
      const next = await withTenantDbContext(ctx.userId, ctx.tenantId, async tx => {
        const row = await getImportDraft(tx, ctx.tenantId, String(req.params.id), true);
        assertDraftVersion(row, draftVersion.parse(req.body.version));
        if (row.kind !== "ALTERNATIVES") throw Object.assign(new Error("Select an Alternatives document."), { statusCode: 422 });
        return updateImportDraft(tx, row, ctx.userId, "saved_as_supporting_document", { status: "SUPPORTING" });
      });
      res.json(publicDraft(next));
    } catch (err) { error(res, err); }
  });
  app.post("/api/import-drafts/:id/prepare", async (req, res) => {
    try {
      const ctx = await context(req, res, true); if (!ctx) return;
      const row = await withTenantDbContext(ctx.userId, ctx.tenantId, async tx => {
        const current = await getImportDraft(tx, ctx.tenantId, String(req.params.id));
        assertDraftVersion(current, draftVersion.parse(req.body.version));
        if (!["PMS", "ALTERNATIVES"].includes(current.kind) || current.status !== "REVIEWED" || !current.review)
          throw Object.assign(new Error("Save an explicitly accepted review before applying this draft."), { statusCode: 422 });
        await validateDraftReview(tx, current, current.review);
        return current;
      });
      if (row.kind === "ALTERNATIVES") {
        res.json({ draft: publicDraft(row), statementReceipt: null });
        return;
      }
      const evidence = structuredClone(row.parsed?.capitalEvidence ||
        classifyPmsStatement({ statementKind: "holdings", isPmsDocument: true }));
      evidence.reportWarnings = [...new Set([...(evidence.reportWarnings || []), ...row.issues])];
      // This summary editor never fabricates investor flows, even after a
      // failed read. Real extracted flows remain in the source evidence.
      const statementReceipt = issuePmsStatementReceipt(evidence, row.fileData, ctx.tenantId, ctx.userId);
      res.json({ draft: publicDraft(row), statementReceipt });
    } catch (err) { error(res, err); }
  });
}

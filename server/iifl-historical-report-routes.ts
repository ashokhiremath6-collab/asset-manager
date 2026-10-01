import type { Express, NextFunction, Request, Response } from "express";
import multer from "multer";
import crypto from "crypto";
import path from "path";
import { and, desc, eq } from "drizzle-orm";
import { unlockPdfIfNeeded } from "./pdf-unlock";
import { entities, iiflHistoricalReports } from "@shared/schema";
import {
  checkTenantRole,
  resolveActiveTenantId,
  withTenantDbContext,
} from "./tenantContext";
import { db } from "./db";
import { parseIiflHistoricalReport } from "./iifl-historical-report-parser";

const ROOT = "/api/iifl-investments/historical-reports";
const MAX_PDF_BYTES = 10 * 1024 * 1024;

type ReportPayload = Awaited<ReturnType<typeof parseIiflHistoricalReport>>;
type UploadMiddleware = (req: Request, res: Response, next: NextFunction) => void;
type RoleGateFactory = (minRole: "analyst" | "viewer") => UploadMiddleware;
type HistoricalRouteDependencies = {
  unlockPdf: typeof unlockPdfIfNeeded;
  parseReport: typeof parseIiflHistoricalReport;
  roleGate: RoleGateFactory;
  uploadSingle: UploadMiddleware;
  withTenantDbContext: typeof withTenantDbContext;
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PDF_BYTES, files: 1, fields: 3, parts: 4 },
});

function sanitizedFileName(value: string): string {
  const basename = path.basename(value.replace(/\\/g, "/"));
  const clean = basename.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200);
  return clean || "iifl-statement.pdf";
}

export function isPdfBuffer(buffer: Buffer): boolean {
  return buffer.length >= 5 && buffer.subarray(0, 5).toString("ascii") === "%PDF-";
}

export function fingerprintPdf(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function ensurePdf(req: Request, res: Response): Buffer | null {
  const file = (req as Request & { file?: Express.Multer.File }).file;
  if (!file) {
    res.status(400).json({ message: "Upload a PDF statement." });
    return null;
  }
  if (!isPdfBuffer(file.buffer)) {
    res.status(415).json({ message: "The uploaded file is not a valid PDF." });
    return null;
  }
  return file.buffer;
}

function handleUploadError(error: unknown, res: Response): void {
  if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
    res.status(413).json({ message: "The PDF exceeds the 10 MB upload limit." });
    return;
  }
  res.status(400).json({ message: "The PDF upload could not be processed." });
}

function roleGate(minRole: "analyst" | "viewer") {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const tenantId = await resolveActiveTenantId(req, res);
      if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, minRole)) return;
      res.locals.iiflHistoricalTenantId = tenantId;
      next();
    } catch {
      if (!res.headersSent) res.status(500).json({ message: "Unable to authorize statement access." });
    }
  };
}

function withPdfUpload(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<void>,
  uploadSingle: UploadMiddleware,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    uploadSingle(req, res, (error: unknown) => {
      if (error) {
        handleUploadError(error, res);
        return;
      }
      void handler(req, res, next).catch(() => {
        if (!res.headersSent) res.status(500).json({ message: "Unable to process the IIFL statement." });
      });
    });
  };
}

function fileFingerprint(req: Request): string | null {
  const file = (req as Request & { file?: Express.Multer.File }).file;
  return file ? fingerprintPdf(file.buffer) : null;
}

async function parseUploadedPdf(
  buffer: Buffer,
  tenantId: string,
  password: string | undefined,
  dependencies: Pick<HistoricalRouteDependencies, "unlockPdf" | "parseReport">,
): Promise<ReportPayload> {
  const parseBuffer = await dependencies.unlockPdf(buffer, tenantId, password);
  return dependencies.parseReport(parseBuffer);
}

export function registerIiflHistoricalReportRoutes(
  app: Express,
  overrides: Partial<HistoricalRouteDependencies> = {},
): void {
  const dependencies: HistoricalRouteDependencies = {
    unlockPdf: unlockPdfIfNeeded,
    parseReport: parseIiflHistoricalReport,
    roleGate,
    uploadSingle: (req, res, next) => upload.single("file")(req, res, next),
    withTenantDbContext,
    ...overrides,
  };

  const passwordRequired = (error: unknown): boolean =>
    (error as { code?: string } | null)?.code === "PASSWORD_REQUIRED";
  const reportReadError = (res: Response, error: unknown): void => {
    if (passwordRequired(error)) {
      res.status(400).json({
        code: "PASSWORD_REQUIRED",
        message: "This PDF is password-protected or the password is incorrect. Enter the PDF password or verify the account holder's PAN.",
      });
      return;
    }
    res.status(422).json({ message: "This PDF could not be read as a supported IIFL / 360 ONE historical report." });
  };

  app.post(`${ROOT}/preview`, dependencies.roleGate("analyst"), withPdfUpload(async (req, res) => {
    const buffer = ensurePdf(req, res);
    if (!buffer) return;
    const tenantId = res.locals.iiflHistoricalTenantId as string;
    const password = typeof req.body?.password === "string" ? req.body.password : undefined;
    try {
      const report = await parseUploadedPdf(buffer, tenantId, password, dependencies);
      res.json({ report, fingerprint: fingerprintPdf(buffer) });
    } catch (error) {
      reportReadError(res, error);
    }
  }, dependencies.uploadSingle));

  app.post(ROOT, dependencies.roleGate("analyst"), withPdfUpload(async (req, res) => {
    const buffer = ensurePdf(req, res);
    if (!buffer) return;
    const actualFingerprint = fingerprintPdf(buffer);
    const fingerprint = typeof req.body?.fingerprint === "string" ? req.body.fingerprint : "";
    const entityId = typeof req.body?.entityId === "string" ? req.body.entityId.trim() : "";
    if (!/^[0-9a-f]{64}$/.test(fingerprint) || fingerprint !== actualFingerprint) {
      res.status(409).json({ message: "The PDF changed after preview. Upload it again and review the preview." });
      return;
    }
    if (!entityId || entityId.length > 128) {
      res.status(400).json({ message: "Choose the account holder for this statement." });
      return;
    }

    const tenantId = res.locals.iiflHistoricalTenantId as string;
    const userId = (req.user as { id?: string } | undefined)?.id;
    if (!userId) {
      res.status(401).json({ message: "Unauthenticated" });
      return;
    }
    const file = (req as Request & { file?: Express.Multer.File }).file!;
    let report: ReportPayload;
    try {
      report = await parseUploadedPdf(
        buffer,
        tenantId,
        typeof req.body?.password === "string" ? req.body.password : undefined,
        dependencies,
      );
    } catch (error) {
      reportReadError(res, error);
      return;
    }

    try {
      const created = await dependencies.withTenantDbContext(userId, tenantId, async (tx) => {
        const [entity] = await tx.select({ id: entities.id })
          .from(entities)
          .where(and(eq(entities.id, entityId), eq(entities.tenantId, tenantId)))
          .limit(1);
        if (!entity) throw Object.assign(new Error("INVALID_ENTITY"), { code: "INVALID_ENTITY" });

        const [existing] = await tx.select({ id: iiflHistoricalReports.id })
          .from(iiflHistoricalReports)
          .where(and(
            eq(iiflHistoricalReports.tenantId, tenantId),
            eq(iiflHistoricalReports.fileSha256, actualFingerprint),
          ))
          .limit(1);
        if (existing) throw Object.assign(new Error("DUPLICATE"), { code: "DUPLICATE" });

        const [row] = await tx.insert(iiflHistoricalReports).values({
          tenantId,
          entityId,
          actorUserId: userId,
          reportDate: report.reportDate,
          periodFrom: report.periodFrom,
          periodTo: report.periodTo,
          report,
          fileName: sanitizedFileName(file.originalname || ""),
          mimeType: "application/pdf",
          fileSize: buffer.length,
          fileSha256: actualFingerprint,
          fileData: buffer,
        }).returning({ id: iiflHistoricalReports.id });
        return row;
      });
      res.status(201).json(created);
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (code === "INVALID_ENTITY") {
        res.status(400).json({ message: "Choose an account holder in this workspace." });
        return;
      }
      if (code === "DUPLICATE" || code === "23505") {
        res.status(409).json({ message: "This PDF statement has already been saved in this workspace." });
        return;
      }
      throw error;
    }
  }, dependencies.uploadSingle));

  app.get(ROOT, roleGate("viewer"), async (req, res) => {
    try {
      const tenantId = res.locals.iiflHistoricalTenantId as string;
      const userId = (req.user as { id?: string } | undefined)?.id;
      if (!userId) { res.status(401).json({ message: "Unauthenticated" }); return; }
      const rows = await withTenantDbContext(userId, tenantId, (tx) =>
        tx.select({
          id: iiflHistoricalReports.id,
          reportDate: iiflHistoricalReports.reportDate,
          periodFrom: iiflHistoricalReports.periodFrom,
          periodTo: iiflHistoricalReports.periodTo,
          entityId: iiflHistoricalReports.entityId,
          fileName: iiflHistoricalReports.fileName,
          report: iiflHistoricalReports.report,
          createdAt: iiflHistoricalReports.createdAt,
        })
          .from(iiflHistoricalReports)
          .where(eq(iiflHistoricalReports.tenantId, tenantId))
          .orderBy(desc(iiflHistoricalReports.reportDate), desc(iiflHistoricalReports.createdAt)),
      );
      res.setHeader("Cache-Control", "private, no-store");
      res.json(rows);
    } catch {
      res.status(500).json({ message: "Unable to load historical IIFL reports." });
    }
  });

  app.get(`${ROOT}/:id/pdf`, roleGate("viewer"), async (req, res) => {
    try {
      const tenantId = res.locals.iiflHistoricalTenantId as string;
      const userId = (req.user as { id?: string } | undefined)?.id;
      if (!userId) { res.status(401).json({ message: "Unauthenticated" }); return; }
      const reportId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      if (!reportId) { res.status(404).json({ message: "Not found" }); return; }
      const [row] = await withTenantDbContext(userId, tenantId, (tx) =>
        tx.select({
          fileData: iiflHistoricalReports.fileData,
          fileName: iiflHistoricalReports.fileName,
        })
          .from(iiflHistoricalReports)
          .where(and(
            eq(iiflHistoricalReports.id, reportId),
            eq(iiflHistoricalReports.tenantId, tenantId),
          ))
          .limit(1),
      );
      if (!row) { res.status(404).json({ message: "Not found" }); return; }

      const safeName = sanitizedFileName(row.fileName);
      const fallbackName = safeName.replace(/[^\x20-\x7e]|["\\;]/g, "_");
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Length", String(row.fileData.length));
      res.setHeader("Content-Disposition", `inline; filename="${fallbackName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`);
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "sandbox");
      res.send(row.fileData);
    } catch {
      res.status(500).json({ message: "Unable to retrieve the historical IIFL PDF." });
    }
  });
}
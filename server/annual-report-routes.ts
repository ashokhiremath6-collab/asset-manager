import type { Express, Request, Response, NextFunction } from "express";
import crypto from "node:crypto";
import multer from "multer";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { companies } from "@shared/schema";
import type { AnnualReportAnalysis, PreparedAnnualReport } from "@shared/annual-reports";
import { checkTenantRole, hasRole, resolveActiveTenantId, withTenantDbContext } from "./tenantContext";
import { ANNUAL_REPORT_MAX_BYTES, discoverAnnualReports, fetchAnnualReportSource } from "./annual-report-fetch";
import { analyzeAnnualReport, extractAnnualReportPages, type ReportPage } from "./annual-report-analysis";
import { isStatementReadingTimeout } from "./statement-reading-deadline";

type Session = {
  tenantId: string; userId: string; companyId: string;
  prepared: PreparedAnnualReport; buffer: Buffer; pages: ReportPage[];
  expires: number; busy: boolean; analysis?: AnnualReportAnalysis;
};
const sessions = new Map<string, Session>();
const busyOwners = new Set<string>();
const SESSION_MS = 60 * 60 * 1000;
const MAX_SESSION_BYTES = 96 * 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: ANNUAL_REPORT_MAX_BYTES, files: 1 } });

export function annualReportSessionScopeMatches(
  session: { tenantId: string; userId: string; companyId: string; expires: number },
  scope: { tenantId: string; userId: string; companyId: string },
  now = Date.now(),
) {
  return session.expires > now && session.tenantId === scope.tenantId &&
    session.userId === scope.userId && session.companyId === scope.companyId;
}

function param(req: Request, key: string): string {
  const value = req.params[key];
  return Array.isArray(value) ? value[0] : value;
}
function fail(res: Response, error: unknown) {
  if (error instanceof z.ZodError) { res.status(400).json({ message: error.issues[0]?.message || "Check the report details." }); return; }
  if (isStatementReadingTimeout(error)) {
    res.status(408).json({ message: "Annual-report reading reached its time limit. No partial summary was accepted. Your prepared source is retained for an explicit retry." }); return;
  }
  // Never send provider messages or uploaded document text to logs/the browser.
  const message = error instanceof Error && /^(This |The (publisher|report|reader)|Report |Only |Choose |No readable|Could not|Private or local|Enter a valid)/.test(error.message)
    ? error.message : "Could not complete annual-report reading. Keep this screen open and retry, or upload a searchable PDF.";
  res.status(422).json({ message });
}
function prune() {
  const now = Date.now();
  for (const [id, session] of sessions) if (session.expires < now && !session.busy) sessions.delete(id);
}
function sessionBytes(session: Session) {
  return session.buffer.length + session.pages.reduce((sum, page) => sum + page.text.length * 2, 0);
}
function retain(session: Session) {
  prune();
  let bytes = [...sessions.values()].reduce((sum, saved) => sum + sessionBytes(saved), 0);
  for (const [id, saved] of sessions) {
    if (sessions.size < 24 && bytes + sessionBytes(session) <= MAX_SESSION_BYTES) break;
    if (!saved.busy) { sessions.delete(id); bytes -= sessionBytes(saved); }
  }
  if (bytes + sessionBytes(session) > MAX_SESSION_BYTES) throw new Error("The reader is busy. Please try preparing this report again shortly.");
  sessions.set(session.prepared.id, session);
}
function uploadOne(req: Request, res: Response, next: NextFunction) {
  upload.single("file")(req, res, error => {
    if (!error) return next();
    res.status(400).json({ message: "Choose one PDF no larger than 20 MB." });
  });
}

async function sourceBytes(req: Request) {
  if (req.file) {
    if (!req.file.originalname.toLowerCase().endsWith(".pdf")) throw new Error("Only PDF annual reports are accepted.");
    return {
      buffer: req.file.buffer, sourceUrl: null,
      fileName: req.file.originalname.replace(/[\/\\\r\n\0]/g, "_").slice(0, 180),
    };
  }
  const { url } = z.object({ url: z.string().url().max(2048) }).parse(req.body);
  const result = await fetchAnnualReportSource(url);
  return { buffer: result.body, sourceUrl: result.url, fileName: "annual-report.pdf" };
}

export function registerAnnualReportRoutes(app: Express) {
  async function context(req: Request, res: Response, write = false) {
    const tenantId = await resolveActiveTenantId(req, res);
    if (!tenantId) return null;
    if (write && !await checkTenantRole(req, res, tenantId, "analyst")) return null;
    const userId = (req.user as any).id as string;
    const companyId = param(req, "companyId");
    const company = await withTenantDbContext(userId, tenantId, tx =>
      tx.query.companies.findFirst({ where: eq(companies.id, companyId) }));
    if (!company) { res.status(404).json({ message: "Company not found." }); return null; }
    return { tenantId, userId, companyId, company };
  }
  function ownedSession(req: Request, res: Response, scope: { tenantId: string; userId: string; companyId: string }) {
    prune();
    const session = sessions.get(param(req, "reportId"));
    if (!session || !annualReportSessionScopeMatches(session, scope)) {
      res.status(404).json({ message: "This temporary report session expired or is unavailable. Prepare the PDF again; no portfolio records were changed." });
      return null;
    }
    return session;
  }
  app.get("/api/companies/:companyId/annual-reports/access", async (req, res) => {
    try {
      const scope = await context(req, res); if (!scope) return;
      res.json({ canAnalyze: await hasRole(scope.userId, scope.tenantId, "analyst") });
    } catch (error) { fail(res, error); }
  });
  app.post("/api/companies/:companyId/annual-reports/discover", async (req, res) => {
    try {
      const scope = await context(req, res); if (!scope) return;
      const candidates = await discoverAnnualReports(scope.company.name, scope.company.ticker,
        /india|nse|bse/i.test(`${scope.company.market || ""} ${scope.company.exchange || ""}`));
      res.json({
        candidates,
        message: candidates.length
          ? "These are search candidates, not verified company/year matches or a guarantee of the latest report. Review the source before analysis."
          : "No annual report could be found automatically. Paste the company's report PDF link or upload it below.",
      });
    } catch {
      res.json({ candidates: [], message: "Automatic discovery is unavailable. Paste an annual-report PDF link or upload the report below; you can continue without discovery." });
    }
  });
  // Authorize before accepting a potentially large multipart upload.
  app.post("/api/companies/:companyId/annual-reports/prepare", async (req, res, next) => {
    try {
      const scope = await context(req, res, true); if (!scope) return;
      res.locals.annualScope = scope; next();
    } catch (error) { fail(res, error); }
  }, uploadOne, async (req, res) => {
    const scope = res.locals.annualScope as NonNullable<Awaited<ReturnType<typeof context>>>;
    const ownerKey = `${scope.tenantId}:${scope.userId}`;
    if (busyOwners.has(ownerKey)) { res.status(409).json({ message: "A report is already being read. Wait for it to finish before starting another." }); return; }
    busyOwners.add(ownerKey);
    try {
      const { buffer, sourceUrl, fileName } = await sourceBytes(req);
      const { pages, totalPages } = await extractAnnualReportPages(buffer);
      const expires = Date.now() + SESSION_MS;
      const prepared: PreparedAnnualReport = {
        id: crypto.randomUUID(), companyName: scope.company.name, ticker: scope.company.ticker,
        fileName, sourceUrl, sha256: crypto.createHash("sha256").update(buffer).digest("hex"),
        pageCount: totalPages, preview: pages.slice(0, 3).map(page => ({ page: page.page, text: page.text.slice(0, 5000) })),
        expiresAt: new Date(expires).toISOString(),
      };
      retain({ ...scope, prepared, buffer, pages, expires, busy: false });
      res.json(prepared);
    } catch (error) { fail(res, error); }
    finally { busyOwners.delete(ownerKey); }
  });
  app.post("/api/companies/:companyId/annual-reports/:reportId/analyze", async (req, res, next) => {
    try {
      const scope = await context(req, res, true); if (!scope) return;
      res.locals.annualScope = scope; next();
    } catch (error) { fail(res, error); }
  }, uploadOne, async (req, res) => {
    let session: Session | null = null;
    let ownerKey: string | null = null;
    try {
      const scope = res.locals.annualScope as NonNullable<Awaited<ReturnType<typeof context>>>;
      const { financialYear, expectedSha256 } = z.object({
        financialYear: z.string().trim().min(4).max(80),
        confirmed: z.union([z.literal(true), z.literal("true")]),
        expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
      }).parse(req.body);
      ownerKey = `${scope.tenantId}:${scope.userId}`;
      const cached = sessions.get(param(req, "reportId"));
      session = cached && annualReportSessionScopeMatches(cached, scope) ? cached : null;
      if (session?.busy || busyOwners.has(ownerKey)) { ownerKey = null; res.status(409).json({ message: "A report is already being read. Wait for it to finish." }); return; }
      if (session && session.prepared.sha256 !== expectedSha256) {
        ownerKey = null;
        res.status(409).json({ message: "The reviewed document changed. Prepare it again and confirm its company and financial year." }); return;
      }
      if (session?.analysis && session.analysis.financialYear === financialYear) { ownerKey = null; res.json(session.analysis); return; }
      busyOwners.add(ownerKey);
      if (!session) {
        // Autoscale instances do not share process memory. Reconstruct only from
        // the explicitly resubmitted source and the exact reviewed bytes.
        const { buffer, sourceUrl, fileName } = await sourceBytes(req);
        const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
        if (sha256 !== expectedSha256) {
          res.status(409).json({ message: "The source PDF has changed since review. Prepare it again before analyzing." }); return;
        }
        const { pages, totalPages } = await extractAnnualReportPages(buffer);
        const expires = Date.now() + SESSION_MS;
        session = {
          ...scope, buffer, pages, expires, busy: false,
          prepared: {
            id: crypto.randomUUID(), companyName: scope.company.name, ticker: scope.company.ticker,
            fileName, sourceUrl, sha256, pageCount: totalPages, preview: [], expiresAt: new Date(expires).toISOString(),
          },
        };
      }
      session.busy = true;
      session.analysis = await analyzeAnnualReport({ pages: session.pages, totalPages: session.prepared.pageCount, companyName: scope.company.name, financialYear });
      res.json(session.analysis);
    } catch (error) { fail(res, error); }
    finally {
      if (ownerKey) { busyOwners.delete(ownerKey); if (session) session.busy = false; }
    }
  });
  app.get("/api/companies/:companyId/annual-reports/:reportId/document", async (req, res) => {
    try {
      const scope = await context(req, res); if (!scope) return;
      const session = ownedSession(req, res, scope); if (!session) return;
      res.set({ "Content-Type": "application/pdf", "Content-Disposition": "inline", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
      res.send(session.buffer);
    } catch (error) { fail(res, error); }
  });
}

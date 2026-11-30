import type { Express, NextFunction, Request, Response } from "express";
import crypto from "node:crypto";
import dns from "node:dns/promises";
import https from "node:https";
import type { IncomingHttpHeaders } from "node:http";
import net from "node:net";
import multer from "multer";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  companies,
  companyResearchReports,
  users,
} from "@shared/schema";
import {
  checkTenantRole,
  hasRole,
  resolveActiveTenantId,
  withTenantDbContext,
} from "./tenantContext";

const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const URL_INSPECTION_TIMEOUT_MS = 12_000;
const MAX_INSPECTION_HTML_BYTES = 64 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PDF_BYTES, files: 1 },
});

function pdfUploadMiddleware(req: Request, res: Response, next: NextFunction) {
  upload.single("file")(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
      res.status(400).json({ message: "PDF reports must be 20 MB or smaller" });
      return;
    }
    res.status(400).json({ message: error.message || "Could not receive the PDF upload" });
  });
}

function param(req: Request, name: string): string {
  const value = req.params[name];
  return Array.isArray(value) ? value[0] : value;
}

const metadataSchema = z.object({
  title: z.string().trim().min(1).max(240),
  publisher: z.string().trim().max(160).optional().nullable(),
  analyst: z.string().trim().max(160).optional().nullable(),
  reportDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), "Enter a valid report date")
    .optional().nullable(),
  notes: z.string().trim().max(4000).optional().nullable(),
});

const publicLinkSchema = metadataSchema.extend({
  url: z.string().trim().url().max(2048),
  title: z.string().trim().min(1).max(240).optional(),
});

const metadataPatchSchema = metadataSchema.partial().strict();

function nullableTrimmed(value: string | null | undefined): string | null {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}

function sha256(value: string | Buffer): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function normalizeMetadata(input: z.infer<typeof metadataSchema>) {
  return {
    title: input.title.trim(),
    publisher: nullableTrimmed(input.publisher),
    analyst: nullableTrimmed(input.analyst),
    reportDate: nullableTrimmed(input.reportDate),
    notes: nullableTrimmed(input.notes),
  };
}

function isPrivateIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b] = parts;
  return a === 0
    || a === 10
    || a === 127
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127)
    || a >= 224;
}

export function isPrivateNetworkAddress(address: string): boolean {
  if (net.isIPv4(address)) return isPrivateIpv4(address);
  if (!net.isIPv6(address)) return true;
  const normalized = address.toLowerCase();
  if (normalized === "::" || normalized === "::1") return true;
  if (normalized.startsWith("fc") || normalized.startsWith("fd") || normalized.startsWith("fe8")
    || normalized.startsWith("fe9") || normalized.startsWith("fea") || normalized.startsWith("feb")) return true;
  const mappedDotted = normalized.match(/^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/);
  if (mappedDotted) return isPrivateIpv4(mappedDotted[1]);
  const mappedHex = normalized.match(/^(?:::|::ffff:|0:0:0:0:0:ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const high = Number.parseInt(mappedHex[1], 16);
    const low = Number.parseInt(mappedHex[2], 16);
    return isPrivateIpv4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
  }
  return false;
}

type ResolvedPublicTarget = {
  url: URL;
  addresses: Array<{ address: string; family: 4 | 6 }>;
};

export async function resolveSafePublicHttpsUrl(rawUrl: string): Promise<ResolvedPublicTarget> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("Enter a valid public HTTPS URL");
  }
  if (url.protocol !== "https:") throw new Error("Only HTTPS report links are accepted");
  if (url.username || url.password) throw new Error("Report links cannot contain credentials");
  if (url.port && url.port !== "443") throw new Error("Report links must use the standard HTTPS port");
  const hostname = url.hostname.toLowerCase();
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    throw new Error("Private or local network links are not accepted");
  }
  const lookupHostname = hostname.startsWith("[") && hostname.endsWith("]")
    ? hostname.slice(1, -1)
    : hostname;
  const directFamily = net.isIP(lookupHostname);
  const addresses = directFamily
    ? [{ address: lookupHostname, family: directFamily as 4 | 6 }]
    : await dns.lookup(lookupHostname, { all: true, verbatim: true }) as Array<{ address: string; family: 4 | 6 }>;
  if (!addresses.length || addresses.some(({ address }) => isPrivateNetworkAddress(address))) {
    throw new Error("Private or local network links are not accepted");
  }
  url.hash = "";
  return { url, addresses };
}

export async function assertSafePublicHttpsUrl(rawUrl: string): Promise<URL> {
  return (await resolveSafePublicHttpsUrl(rawUrl)).url;
}

type PinnedResponse = {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
};

async function requestPinned(target: ResolvedPublicTarget): Promise<PinnedResponse> {
  let lastError: Error | null = null;
  for (const resolved of target.addresses) {
    try {
      return await new Promise<PinnedResponse>((resolve, reject) => {
        let settled = false;
        const finish = (value: PinnedResponse) => {
          if (settled) return;
          settled = true;
          resolve(value);
        };
        const request = https.request(target.url, {
          method: "GET",
          headers: {
            "User-Agent": "EquityDecisionDesk/1.0 public-report-link-check",
            Accept: "application/pdf,text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
            Range: `bytes=0-${MAX_INSPECTION_HTML_BYTES - 1}`,
          },
          timeout: URL_INSPECTION_TIMEOUT_MS,
          lookup: ((_hostname: string, _options: any, callback: any) => {
            if (_options?.all) {
              callback(null, [{ address: resolved.address, family: resolved.family }]);
            } else {
              callback(null, resolved.address, resolved.family);
            }
          }) as any,
        }, (response) => {
          const status = response.statusCode || 0;
          const contentType = String(response.headers["content-type"] || "").toLowerCase();
          if (!contentType.includes("text/html") && !contentType.includes("application/xhtml+xml")) {
            finish({ status, headers: response.headers, body: "" });
            response.destroy();
            return;
          }
          const chunks: Buffer[] = [];
          let bytes = 0;
          const finishHtml = () => finish({
            status,
            headers: response.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
          response.on("data", (chunk: Buffer) => {
            if (bytes >= MAX_INSPECTION_HTML_BYTES) return;
            const remaining = MAX_INSPECTION_HTML_BYTES - bytes;
            const piece = Buffer.from(chunk).subarray(0, remaining);
            chunks.push(piece);
            bytes += piece.length;
            if (bytes >= MAX_INSPECTION_HTML_BYTES) {
              finishHtml();
              response.destroy();
            }
          });
          response.on("end", finishHtml);
          response.on("close", finishHtml);
          response.on("error", (error) => {
            if (!settled) reject(error);
          });
        });
        request.on("timeout", () => request.destroy(new Error("The report link timed out")));
        request.on("error", (error) => {
          if (!settled) reject(error);
        });
        request.end();
      });
    } catch (error) {
      lastError = error instanceof Error ? error : new Error("The report link could not be opened");
    }
  }
  throw lastError || new Error("The report link could not be opened");
}

function headerValue(headers: IncomingHttpHeaders, name: string): string {
  const value = headers[name];
  return Array.isArray(value) ? value[0] || "" : String(value || "");
}

export function looksRestrictedHtml(html: string, url: URL): boolean {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, " ").trim() || "";
  const sample = `${title}\n${html.slice(0, MAX_INSPECTION_HTML_BYTES)}`.toLowerCase();
  if (/\/(?:login|log-in|signin|sign-in|subscribe|subscription|paywall)(?:\/|$)/i.test(url.pathname)) return true;
  return [
    /subscribe (?:to|in order to) (?:continue|read|unlock|access)/,
    /sign in to (?:continue|read|access|unlock)/,
    /log in to (?:continue|read|access|unlock)/,
    /subscription (?:is )?required/,
    /already a subscriber\?/,
    /premium content.{0,80}(?:subscribe|sign in|log in)/,
    /(?:metered|hard)[-_ ]paywall/,
    /verify you are human/,
    /<title[^>]*>\s*(?:just a moment|access denied|attention required)/,
  ].some((pattern) => pattern.test(sample));
}

export async function inspectPublicReportUrl(rawUrl: string): Promise<{
  url: string;
  domain: string;
  title: string | null;
}> {
  let current = await resolveSafePublicHttpsUrl(rawUrl);
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    const response = await requestPinned(current);
    if (response.status >= 300 && response.status < 400) {
      const location = headerValue(response.headers, "location");
      if (!location || redirect === MAX_REDIRECTS) throw new Error("The report link redirects too many times");
      current = await resolveSafePublicHttpsUrl(new URL(location, current.url).toString());
      continue;
    }
    if (response.status === 401 || response.status === 403 || response.status === 402) {
      throw new Error("Restricted or paywalled report links are not accepted");
    }
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`The report link could not be opened (HTTP ${response.status})`);
    }
    const contentType = headerValue(response.headers, "content-type").toLowerCase();
    let title: string | null = null;
    if (contentType.includes("text/html")) {
      if (looksRestrictedHtml(response.body, current.url)) {
        throw new Error("Restricted or paywalled report links are not accepted");
      }
      const match = response.body.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      title = match?.[1]?.replace(/\s+/g, " ").trim().slice(0, 240) || null;
    }
    return { url: current.url.toString(), domain: current.url.hostname.toLowerCase(), title };
  }
  throw new Error("The report link could not be verified");
}

export function validateProprietaryPdf(file: Express.Multer.File | undefined): {
  fileName: string;
  sha256: string;
} {
  if (!file) throw new Error("Choose a PDF report to upload");
  const fileName = file.originalname.trim();
  if (!fileName || fileName.length > 180 || /[\/\\\0]/.test(fileName)) {
    throw new Error("The PDF filename is invalid or too long");
  }
  if (!fileName.toLowerCase().endsWith(".pdf") || file.mimetype.toLowerCase() !== "application/pdf") {
    throw new Error("Only PDF files are accepted");
  }
  if (!file.size || file.size > MAX_PDF_BYTES) throw new Error("PDF reports must be 20 MB or smaller");
  const signatureOffset = file.buffer.subarray(0, Math.min(1024, file.buffer.length)).indexOf(Buffer.from("%PDF-"));
  if (signatureOffset < 0) throw new Error("The uploaded file does not have a valid PDF signature");
  return {
    fileName,
    sha256: sha256(file.buffer),
  };
}

function decodeSearchText(value: string): string {
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseYahooResearchSearchResults(html: string): Array<{ title: string; url: string }> {
  const candidates: Array<{ title: string; url: string }> = [];
  const seen = new Set<string>();
  const resultPattern = /<div[^>]*class=["'][^"']*compTitle[^"']*["'][^>]*>[\s\S]*?<a[^>]*href=["']([^"']+)["'][^>]*>[\s\S]*?<h3[^>]*class=["'][^"']*title[^"']*["'][^>]*>([\s\S]*?)<\/h3>/gi;
  let match: RegExpExecArray | null;
  while ((match = resultPattern.exec(html)) !== null) {
    if (candidates.length >= 8) break;
    let resultUrl: URL;
    try {
      resultUrl = new URL(decodeSearchText(match[1]), "https://search.yahoo.com");
      if (resultUrl.hostname === "r.search.yahoo.com") {
        const encodedDirect = resultUrl.pathname.match(/\/RU=([^/]+)\/RK=/)?.[1];
        if (!encodedDirect) continue;
        resultUrl = new URL(decodeURIComponent(encodedDirect));
      }
      if (resultUrl.protocol !== "https:" || resultUrl.hostname.endsWith("yahoo.com")) continue;
    } catch {
      continue;
    }
    const title = decodeSearchText(match[2]).slice(0, 240);
    if (!/(research|brokerage|initiat|coverage|analyst|report|target|rating)/i.test(title)) continue;
    const key = resultUrl.toString();
    if (!title || seen.has(key)) continue;
    seen.add(key);
    candidates.push({ title, url: key });
  }
  return candidates;
}

export async function discoverPublicReportCandidates(companyName: string, ticker: string | null) {
  const cleanName = companyName.replace(/\b(Ltd\.?|Limited|Pvt\.?|Private|Inc\.?|Corporation|Corp\.?)\b/gi, "").trim();
  const baseTicker = ticker?.replace(/\.(NS|BO)$/i, "");
  const queries = [
    `"${cleanName}" ${baseTicker || ""} equity research report`.replace(/\s+/g, " ").trim(),
    `"${cleanName}" equity research report`,
  ];
  let candidates: Array<{ title: string; url: string }> = [];
  for (const query of Array.from(new Set(queries))) {
    try {
      const response = await fetch(`https://search.yahoo.com/search?p=${encodeURIComponent(query)}`, {
        signal: AbortSignal.timeout(URL_INSPECTION_TIMEOUT_MS),
        headers: {
          "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9",
          Accept: "text/html,application/xhtml+xml",
        },
      });
      if (!response.ok) continue;
      candidates = parseYahooResearchSearchResults(await response.text());
      if (candidates.length) break;
    } catch {
      continue;
    }
  }

  const verified = await Promise.all(candidates.map(async (candidate) => {
    try {
      const inspected = await inspectPublicReportUrl(candidate.url);
      return {
        title: candidate.title || inspected.title || inspected.domain,
        url: inspected.url,
        domain: inspected.domain,
      };
    } catch {
      return null;
    }
  }));
  return verified.filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null);
}

function publicReportSelect() {
  return {
    id: companyResearchReports.id,
    tenantId: companyResearchReports.tenantId,
    companyId: companyResearchReports.companyId,
    kind: companyResearchReports.kind,
    title: companyResearchReports.title,
    publisher: companyResearchReports.publisher,
    analyst: companyResearchReports.analyst,
    reportDate: companyResearchReports.reportDate,
    notes: companyResearchReports.notes,
    sourceUrl: companyResearchReports.sourceUrl,
    sourceDomain: companyResearchReports.sourceDomain,
    accessStatus: companyResearchReports.accessStatus,
    uploadedByUserId: companyResearchReports.uploadedByUserId,
    uploadedByUsername: users.username,
    fileName: companyResearchReports.fileName,
    fileSize: companyResearchReports.fileSize,
    createdAt: companyResearchReports.createdAt,
    updatedAt: companyResearchReports.updatedAt,
  };
}

function sendRouteError(res: Response, error: any) {
  if (error?.code === "23505") {
    res.status(409).json({ message: "This report is already in the workspace" });
    return;
  }
  if (error instanceof z.ZodError) {
    res.status(400).json({ message: error.issues[0]?.message || "Invalid report details" });
    return;
  }
  const message = error instanceof Error ? error.message : "Research report operation failed";
  const status = /valid|only|must|choose|restricted|paywalled|private|local|could not|redirect/i.test(message) ? 400 : 500;
  res.status(status).json({ message });
}

export function registerResearchReportRoutes(app: Express) {
  app.get("/api/companies/:id/research-reports/access", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const userId = (req.user as any).id as string;
      res.json({ canManage: await hasRole(userId, tenantId, "analyst") });
    } catch (error) { sendRouteError(res, error); }
  });

  app.get("/api/companies/:id/research-reports", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const userId = (req.user as any).id as string;
      const rows = await withTenantDbContext(userId, tenantId, (tx) =>
        tx.select(publicReportSelect())
          .from(companyResearchReports)
          .leftJoin(users, eq(users.id, companyResearchReports.uploadedByUserId))
          .where(and(eq(companyResearchReports.tenantId, tenantId), eq(companyResearchReports.companyId, param(req, "id"))))
          .orderBy(desc(companyResearchReports.reportDate), desc(companyResearchReports.createdAt))
      );
      res.json(rows);
    } catch (error) { sendRouteError(res, error); }
  });

  app.post("/api/companies/:id/research-reports/discover", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = (req.user as any).id as string;
      const company = await withTenantDbContext(userId, tenantId, (tx) =>
        tx.query.companies.findFirst({ where: eq(companies.id, param(req, "id")) })
      );
      if (!company) { res.status(404).json({ message: "Company not found" }); return; }
      const discovered = await discoverPublicReportCandidates(company.name, company.ticker);
      let added = 0;
      await withTenantDbContext(userId, tenantId, async (tx) => {
        for (const item of discovered) {
          const inserted = await tx.insert(companyResearchReports).values({
            tenantId,
            companyId: company.id,
            kind: "PUBLIC_LINK",
            title: item.title.slice(0, 240),
            publisher: item.domain,
            sourceUrl: item.url,
            sourceUrlSha256: sha256(item.url),
            sourceDomain: item.domain,
            accessStatus: "PUBLIC",
            uploadedByUserId: userId,
          }).onConflictDoNothing().returning({ id: companyResearchReports.id });
          added += inserted.length;
        }
      });
      res.json({ added, discovered: discovered.length });
    } catch (error) { sendRouteError(res, error); }
  });

  app.post("/api/companies/:id/research-reports/public-link", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = (req.user as any).id as string;
      const input = publicLinkSchema.parse(req.body);
      const inspected = await inspectPublicReportUrl(input.url);
      const title = input.title?.trim() || inspected.title || inspected.domain;
      const [created] = await withTenantDbContext(userId, tenantId, async (tx) => {
        const company = await tx.query.companies.findFirst({ where: eq(companies.id, param(req, "id")) });
        if (!company) throw new Error("Company not found");
        return tx.insert(companyResearchReports).values({
          ...normalizeMetadata({ ...input, title }),
          tenantId,
          companyId: company.id,
          kind: "PUBLIC_LINK",
          sourceUrl: inspected.url,
          sourceUrlSha256: sha256(inspected.url),
          sourceDomain: inspected.domain,
          accessStatus: "PUBLIC",
          uploadedByUserId: userId,
        }).returning();
      });
      res.status(201).json(created);
    } catch (error) { sendRouteError(res, error); }
  });

  app.post("/api/companies/:id/research-reports/upload", pdfUploadMiddleware, async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = (req.user as any).id as string;
      const fileDetails = validateProprietaryPdf(req.file);
      const metadata = metadataSchema.parse(req.body);
      const [created] = await withTenantDbContext(userId, tenantId, async (tx) => {
        const company = await tx.query.companies.findFirst({ where: eq(companies.id, param(req, "id")) });
        if (!company) throw new Error("Company not found");
        return tx.insert(companyResearchReports).values({
          ...normalizeMetadata(metadata),
          tenantId,
          companyId: company.id,
          kind: "PROPRIETARY_PDF",
          uploadedByUserId: userId,
          fileName: fileDetails.fileName,
          mimeType: "application/pdf",
          fileSize: req.file!.size,
          fileSha256: fileDetails.sha256,
          fileData: req.file!.buffer,
        }).returning();
      });
      res.status(201).json({ ...created, fileData: undefined, fileSha256: undefined });
    } catch (error) { sendRouteError(res, error); }
  });

  app.patch("/api/research-reports/:id", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = (req.user as any).id as string;
      const patch = metadataPatchSchema.parse(req.body);
      const normalized = Object.fromEntries(
        Object.entries(patch).map(([key, value]) => [key, key === "title" ? value?.trim() : nullableTrimmed(value as any)])
      );
      const [updated] = await withTenantDbContext(userId, tenantId, (tx) =>
        tx.update(companyResearchReports)
          .set({ ...normalized, updatedAt: new Date() })
          .where(and(eq(companyResearchReports.id, param(req, "id")), eq(companyResearchReports.tenantId, tenantId)))
          .returning()
      );
      if (!updated) { res.status(404).json({ message: "Research report not found" }); return; }
      res.json({ ...updated, fileData: undefined, fileSha256: undefined });
    } catch (error) { sendRouteError(res, error); }
  });

  app.get("/api/research-reports/:id/download", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const userId = (req.user as any).id as string;
      const report = await withTenantDbContext(userId, tenantId, (tx) =>
        tx.query.companyResearchReports.findFirst({
          where: and(eq(companyResearchReports.id, param(req, "id")), eq(companyResearchReports.tenantId, tenantId)),
        })
      );
      if (!report || report.kind !== "PROPRIETARY_PDF" || !report.fileData) {
        res.status(404).json({ message: "Research report not found" }); return;
      }
      const safeName = (report.fileName || "research-report.pdf").replace(/["\r\n]/g, "_");
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Length", report.fileData.length.toString());
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
      res.setHeader("Cache-Control", "private, no-store");
      res.send(report.fileData);
    } catch (error) { sendRouteError(res, error); }
  });

  app.delete("/api/research-reports/:id", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = (req.user as any).id as string;
      const [deleted] = await withTenantDbContext(userId, tenantId, (tx) =>
        tx.delete(companyResearchReports)
          .where(and(eq(companyResearchReports.id, param(req, "id")), eq(companyResearchReports.tenantId, tenantId)))
          .returning({ id: companyResearchReports.id })
      );
      if (!deleted) { res.status(404).json({ message: "Research report not found" }); return; }
      res.json({ ok: true });
    } catch (error) { sendRouteError(res, error); }
  });
}
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Express, NextFunction, Request, Response } from "express";
import {
  fingerprintPdf,
  isPdfBuffer,
  registerIiflHistoricalReportRoutes,
} from "./iifl-historical-report-routes";
import { parseIiflHistoricalReport } from "./iifl-historical-report-parser";
import type { unlockPdfIfNeeded } from "./pdf-unlock";
import type { withTenantDbContext } from "./tenantContext";

type Middleware = (req: Request, res: Response, next: NextFunction) => void;
type Report = Awaited<ReturnType<typeof parseIiflHistoricalReport>>;
const PREVIEW_PATH = "/api/iifl-investments/historical-reports/preview";
const SAVE_PATH = "/api/iifl-investments/historical-reports";

function syntheticReportPdf(): Buffer {
  const pageWidth = 1400;
  const pageHeight = 850;
  const pages = Array.from({ length: 8 }, () => [] as Array<{ text: string; x: number; y: number }>);
  const put = (page: number, text: string, x: number, y: number) => pages[page - 1].push({ text, x, y });
  const escape = (text: string) => text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

  put(1, "Report As On Date", 341, 139);
  put(1, "31 Mar 2026", 367, 160);
  put(6, "Detailed Holding Statement as on 31 Mar 2026", 82, 157);
  put(6, "MANAGED ACCOUNTS EQUITY", 847, 235);
  for (const [text, x, y] of [
    ["Instrument Name", 35, 299], ["Portfolio Manager", 215, 299], ["Quantity", 341, 299],
    ["Holding Cost *", 406, 299], ["Net Asset", 519, 285], ["Value *", 532, 299],
    ["Holding %", 581, 299],
  ] as Array<[string, number, number]>) put(6, text, x, y);
  put(6, "Fund Alpha [ALPHA1]", 35, 323);
  put(6, "Portfolio Manager Ltd", 215, 323);
  put(6, "10", 315, 323);
  put(6, "100.00", 402, 323);
  put(6, "150.00", 492, 323);
  put(6, "50.00 %", 581, 323);

  put(8, "Transaction Statement Report From 01 Apr 25 to 31 Mar 26", 80, 167);
  for (const [text, x, y] of [
    ["Scrip/Portfolio Name", 35, 222], ["Folio", 452, 215], ["Number", 438, 229],
    ["Transaction", 504, 215], ["Date", 540, 229], ["Transaction", 568, 215],
    ["Type", 568, 229], ["Quantity", 714, 222], ["Accrued", 911, 215],
    ["Interest*", 909, 229], ["Transaction", 1005, 215], ["Value*", 1031, 229],
    ["STT", 1102, 222],
  ] as Array<[string, number, number]>) put(8, text, x, y);
  put(8, "No data available to generate Transaction Statement", 35, 257);
  put(8, "Cash Flow Statement From 01 Apr 25 to 31 Mar 26", 80, 344);
  for (const [text, x, y] of [
    ["Date", 35, 409], ["Ledger Name", 111, 409], ["Portfolio Name", 241, 409],
    ["Narration", 441, 409], ["Inflow*", 820, 409], ["Outflow*", 949, 409],
    ["Cumulative", 1068, 395], ["Amount*", 1080, 409],
  ] as Array<[string, number, number]>) put(8, text, x, y);
  put(8, "No data available to generate Cash Flow Report", 35, 438);
  put(8, "Corporate Action Statement From 01 Apr 25 to 31 Mar 26", 80, 500);
  put(8, "Total Portfolio Value", 868, 700);
  put(8, "150.00", 913, 725);

  const objects: string[] = [];
  const pageRefs: number[] = [];
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = "";
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  for (let index = 0; index < pages.length; index++) {
    const pageId = 4 + index * 2;
    const contentId = pageId + 1;
    pageRefs.push(pageId);
    const commands = pages[index].map(({ text, x, y }) =>
      `BT /F1 8 Tf 1 0 0 1 ${x} ${pageHeight - y} Tm (${escape(text)}) Tj ET`).join("\n");
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] ` +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId] = `<< /Length ${Buffer.byteLength(commands, "ascii")} >>\nstream\n${commands}\nendstream`;
  }
  objects[2] = `<< /Type /Pages /Kids [${pageRefs.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageRefs.length} >>`;

  const chunks = [Buffer.from("%PDF-1.4\n", "ascii")];
  const offsets = [0];
  let length = chunks[0].length;
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = length;
    const object = Buffer.from(`${id} 0 obj\n${objects[id]}\nendobj\n`, "ascii");
    chunks.push(object);
    length += object.length;
  }
  const xrefOffset = length;
  const xref = [
    `xref\n0 ${objects.length}\n`,
    "0000000000 65535 f \n",
    ...offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`),
    `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  ].join("");
  chunks.push(Buffer.from(xref, "ascii"));
  return Buffer.concat(chunks);
}

const DECRYPTED_REPORT = syntheticReportPdf();

function buildRoute(options: {
  unlockPdf: typeof unlockPdfIfNeeded;
  parseReport?: (buffer: Buffer) => Promise<Report>;
  role?: string;
  withTenantDbContext?: typeof withTenantDbContext;
}, routePath = PREVIEW_PATH) {
  const routes = new Map<string, Middleware[]>();
  const app = {
    post: (path: string, ...handlers: Middleware[]) => routes.set(path, handlers),
    get: () => app,
  } as unknown as Express;
  registerIiflHistoricalReportRoutes(app, {
    unlockPdf: options.unlockPdf,
    parseReport: options.parseReport ?? parseIiflHistoricalReport,
    roleGate: () => (req, res, next) => {
      if ((options.role ?? "analyst") !== "analyst") {
        res.status(403).json({ message: "Forbidden" });
        return;
      }
      // Tenant identity is set by the authenticated server context, never the body.
      res.locals.iiflHistoricalTenantId = (req as Request & { activeTenantId?: string }).activeTenantId ?? "tenant-a";
      next();
    },
    uploadSingle: (_req, _res, next) => next(),
    ...(options.withTenantDbContext ? { withTenantDbContext: options.withTenantDbContext } : {}),
  });
  const handlers = routes.get(routePath);
  assert.ok(handlers, "requested route should be registered");

  return (input: { buffer: Buffer; body?: Record<string, unknown>; activeTenantId?: string }) =>
    new Promise<{ status: number; body: unknown }>((resolve, reject) => {
      const req = {
        body: input.body ?? {},
        activeTenantId: input.activeTenantId,
        user: { id: "test-user" },
        file: {
          buffer: input.buffer,
          originalname: "annual-report.pdf",
          mimetype: "application/pdf",
          size: input.buffer.length,
        },
      } as unknown as Request & { activeTenantId?: string; file: Express.Multer.File };
      const res = {
        locals: {},
        statusCode: 200,
        status(code: number) { this.statusCode = code; return this; },
        json(body: unknown) { resolve({ status: this.statusCode, body }); return this; },
      } as unknown as Response & { statusCode: number };

      let index = 0;
      const next = (error?: unknown) => {
        if (error) { reject(error); return; }
        const handler = handlers[index++];
        if (!handler) { reject(new Error("Preview middleware ended without a response")); return; }
        handler(req, res, next);
      };
      next();
    });
}

function buildPreviewRoute(options: Parameters<typeof buildRoute>[0]) {
  return buildRoute(options, PREVIEW_PATH);
}

function fakePanUnlocker(options: {
  panPasswordsByTenant: Record<string, string[]>;
}): typeof unlockPdfIfNeeded {
  return (async (original, tenantId, explicitPassword) => {
    const token = original.toString("ascii").split(":")[1];
    const passwordRequired = () => Object.assign(new Error("private upstream detail"), { code: "PASSWORD_REQUIRED" });
    const expected = token === "upper"
      ? "SAMPLEPAN"
      : token === "lower"
        ? "samplepan"
        : token === "explicit"
          ? "manual-test-password"
          : "not-a-match";
    const candidates = [
      ...(explicitPassword ? [explicitPassword] : []),
      ...(options.panPasswordsByTenant[tenantId] ?? []),
    ];
    if (!candidates.includes(expected)) throw passwordRequired();
    return Buffer.from(DECRYPTED_REPORT);
  }) as typeof unlockPdfIfNeeded;
}

function encryptedPdf(token: string): Buffer {
  return Buffer.from(`%PDF-1.7\nENCRYPTED:${token}`, "ascii");
}

test("recognizes only the PDF signature and fingerprints the exact uploaded bytes", () => {
  const valid = Buffer.from("%PDF-1.7\nstatement");
  assert.equal(isPdfBuffer(valid), true);
  assert.equal(isPdfBuffer(Buffer.from("a PDF file")), false);
  assert.equal(fingerprintPdf(valid), "a961a296f806770c917ade39c738c4d149e0e0ed71792803a481f1d5d8145d63");
  assert.notEqual(fingerprintPdf(valid), fingerprintPdf(Buffer.from("%PDF-1.7\nother")));
});

test("preview auto-unlocks with uppercase and lowercase tenant PAN candidates and parses the decrypted copy", async () => {
  const unlockPdf = fakePanUnlocker({
    panPasswordsByTenant: { "tenant-a": ["SAMPLEPAN", "samplepan"], "tenant-b": ["OTHERPAN"] },
  });
  const preview = buildPreviewRoute({ unlockPdf });

  for (const token of ["upper", "lower"]) {
    const original = encryptedPdf(token);
    const result = await preview({ buffer: original, body: { tenantId: "tenant-b" } });
    assert.equal(result.status, 200);
    assert.equal((result.body as { fingerprint: string }).fingerprint, fingerprintPdf(original));
    assert.equal((result.body as { report: Report }).report.holdings[0].name, "Fund Alpha");
    assert.equal((result.body as { report: Report }).report.portfolioTotal, 150);
  }
});

test("preview accepts an explicit password and returns a generic PASSWORD_REQUIRED error for missing or wrong passwords", async () => {
  const preview = buildPreviewRoute({
    unlockPdf: fakePanUnlocker({ panPasswordsByTenant: { "tenant-a": [] } }),
  });
  const original = encryptedPdf("explicit");

  const supplied = await preview({ buffer: original, body: { password: "manual-test-password" } });
  assert.equal(supplied.status, 200);
  assert.equal((supplied.body as { fingerprint: string }).fingerprint, fingerprintPdf(original));
  assert.equal((supplied.body as { report: Report }).report.holdings[0].name, "Fund Alpha");

  for (const password of [undefined, "wrong-test-password"]) {
    const result = await preview({
      buffer: original,
      body: password === undefined ? {} : { password },
    });
    assert.equal(result.status, 400);
    assert.deepEqual(result.body, {
      code: "PASSWORD_REQUIRED",
      message: "This PDF is password-protected or the password is incorrect. Enter the PDF password or verify the account holder's PAN.",
    });
    assert.doesNotMatch(JSON.stringify(result.body), /wrong-test-password|private upstream detail|manual-test-password/);
  }
});

test("unauthorized roles cannot trigger PAN lookup and client tenant fields do not select PAN scope", async () => {
  let unlockCalls: Array<{ tenantId: string; password?: string }> = [];
  const unlockPdf = (async (_buffer, tenantId, password) => {
    unlockCalls.push({ tenantId, password });
    return Buffer.from(DECRYPTED_REPORT);
  }) as typeof unlockPdfIfNeeded;
  const denied = buildPreviewRoute({ unlockPdf, role: "viewer" });
  const deniedResult = await denied({ buffer: encryptedPdf("upper"), body: { tenantId: "tenant-a" } });
  assert.equal(deniedResult.status, 403);
  assert.equal(unlockCalls.length, 0);

  const authorized = buildPreviewRoute({ unlockPdf });
  const result = await authorized({
    buffer: encryptedPdf("upper"),
    body: { tenantId: "tenant-b" },
    activeTenantId: "tenant-a",
  });
  assert.equal(result.status, 200);
  assert.deepEqual(unlockCalls, [{ tenantId: "tenant-a", password: undefined }]);
});

test("confirmation reparses the decrypted copy while hashing and retaining the original encrypted PDF", async () => {
  const original = encryptedPdf("upper");
  const unlockPdf = fakePanUnlocker({
    panPasswordsByTenant: { "tenant-a": ["SAMPLEPAN"] },
  });
  let contextTenant = "";
  let selectCall = 0;
  let savedValues: Record<string, unknown> | undefined;
  const tx = {
    select: () => ({
      from() { return this; },
      where() { return this; },
      async limit() {
        selectCall++;
        return selectCall === 1 ? [{ id: "entity-in-tenant-a" }] : [];
      },
    }),
    insert: () => ({
      values(values: Record<string, unknown>) {
        savedValues = values;
        return { returning: async () => [{ id: "saved-report-id" }] };
      },
    }),
  };
  const withTenantContext = (async (_userId: string, tenantId: string, callback: (value: unknown) => Promise<unknown>) => {
    contextTenant = tenantId;
    return callback(tx);
  }) as unknown as typeof withTenantDbContext;
  const save = buildRoute({
    unlockPdf,
    withTenantDbContext: withTenantContext,
  }, SAVE_PATH);

  const result = await save({
    buffer: original,
    activeTenantId: "tenant-a",
    body: {
      tenantId: "tenant-b",
      entityId: "entity-in-tenant-a",
      fingerprint: fingerprintPdf(original),
    },
  });

  assert.equal(result.status, 201);
  assert.equal(contextTenant, "tenant-a");
  assert.ok(savedValues);
  assert.equal(savedValues.fileSha256, fingerprintPdf(original));
  assert.equal(savedValues.fileSize, original.length);
  assert.ok(Buffer.from(savedValues.fileData as Uint8Array).equals(original));
  assert.equal((savedValues.report as Report).holdings[0].name, "Fund Alpha");
});
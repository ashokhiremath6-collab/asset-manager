import type { Express } from "express";
import multer from "multer";
import { createHash } from "node:crypto";
import { checkTenantRole, resolveActiveTenantId, withTenantDbContext } from "./tenantContext";
import { confirmRedemptions, parseRedemptions, redemptionPreview } from "./fund-redemption-import";
import { confirmFundHistory, fundHistoryReview, parseFundHistory, type FundOpeningInput } from "./fund-history-import";

export function registerFundRedemptionRoutes(app: Express) {
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 1 } });
  for (const stage of ["preview", "confirm"] as const) {
    app.post(`/api/fund-redemptions/${stage}`, async (req, res, next) => {
      const tenantId = await resolveActiveTenantId(req, res);
      if (!tenantId || !await checkTenantRole(req, res, tenantId, "analyst")) return;
      res.locals.redemptionTenant = tenantId;
      upload.single("file")(req, res, error => {
        if (error) { res.status(400).json({ message: "Upload one redemption spreadsheet, no larger than 5 MB." }); return; }
        next();
      });
    }, async (req, res) => {
      try {
        if (!req.file) throw new Error("Choose a redemption spreadsheet.");
        const rows = parseRedemptions(req.file.buffer);
        if (!rows) throw new Error("This is not a supported redemption transaction statement.");
        const tenantId = res.locals.redemptionTenant as string;
        const result = await withTenantDbContext((req.user as any).id, tenantId, async tx => {
          if (stage === "preview") return { rows: await redemptionPreview(tx, tenantId, rows) };
          const selections = JSON.parse(req.body.selections || "null");
          if (!Array.isArray(selections) || selections.some(c => !c || typeof c.fingerprint !== "string" || typeof c.fundId !== "string")) {
            throw new Error("Review all redemption rows first.");
          }
          return confirmRedemptions(tx, tenantId, (req.user as any).id, rows, selections,
            createHash("sha256").update(req.file!.buffer).digest("hex"));
        });
        res.setHeader("Cache-Control", "private, no-store");
        res.json(result);
      } catch (error) {
        res.status(400).json({ message: error instanceof Error ? error.message : "Redemption import failed. Nothing was saved." });
      }
    });
  }

  const historyUpload = multer({ storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 5 } });
  for (const stage of ["preview", "confirm"] as const) {
    app.post(`/api/fund-history/${stage}`, async (req, res, next) => {
      const tenantId = await resolveActiveTenantId(req, res);
      if (!tenantId || !await checkTenantRole(req, res, tenantId, "analyst")) return;
      res.locals.historyTenant = tenantId;
      historyUpload.single("file")(req, res, error => {
        if (error) { res.status(400).json({ message: "Upload one transaction spreadsheet under 5 MB." }); return; }
        next();
      });
    }, async (req, res) => {
      try {
        if (!req.file || !/\.(xlsx|txt)$/i.test(req.file.originalname))
          throw new Error("Choose an Excel .xlsx or supported .txt transaction statement.");
        const source = parseFundHistory(req.file.buffer, req.file.originalname);
        const tenantId = res.locals.historyTenant as string;
        const opening = req.body.opening ? JSON.parse(req.body.opening) as FundOpeningInput : undefined;
        const result = await withTenantDbContext((req.user as any).id, tenantId, async tx => {
          if (stage === "preview") return fundHistoryReview(tx, tenantId, source,
            typeof req.body.holdingId === "string" ? req.body.holdingId : undefined, opening);
          if (typeof req.body.holdingId !== "string" || typeof req.body.receipt !== "string")
            throw new Error("Review and select the matching holding first.");
          return confirmFundHistory(tx, tenantId, source, (req.user as any).id,
            req.body.holdingId, req.body.receipt,
            req.body.verified === "true", opening);
        });
        res.setHeader("Cache-Control", "private, no-store");
        res.json(result);
      } catch (error) {
        res.status(400).json({ message: error instanceof Error ? error.message : "Import failed. Nothing was saved." });
      }
    });
  }
}
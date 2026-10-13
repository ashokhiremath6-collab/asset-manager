import type { Express } from "express";
import multer from "multer";
import { createHash } from "node:crypto";
import { checkTenantRole, resolveActiveTenantId, withTenantDbContext } from "./tenantContext";
import { confirmRedemptions, parseRedemptions, redemptionPreview } from "./fund-redemption-import";
import {
  confirmFundHistory, confirmKotakFlexiHistoryReplacement, fundHistoryReview,
  FundHistoryReplacementConflict, parseFundHistory, reviewKotakFlexiHistoryReplacement, type FundOpeningInput,
} from "./fund-history-import";
import { confirmFundLink, loadFundLinkPositions, reviewFundLinks } from "./fund-history-links";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { storage } from "./storage";
import { registerApprovedFundRestorationRoutes } from "./approved-fund-restoration-routes";
import { registerApprovedOvernightRepairRoutes } from "./approved-overnight-repair-routes";
import { registerApprovedHdfcSwitchLinks } from "./approved-hdfc-switch-link-routes";
import { registerApprovedFlexiOctoberPurchaseRoutes } from "./approved-flexi-october-purchase-routes";
import { registerBalancedRepairRoutes } from "./approved-balanced-advantage-repair-routes";

export function registerFundRedemptionRoutes(app: Express) {
  registerApprovedFundRestorationRoutes(app);
  registerApprovedOvernightRepairRoutes(app);
  registerApprovedHdfcSwitchLinks(app);
  registerApprovedFlexiOctoberPurchaseRoutes(app);
  registerBalancedRepairRoutes(app);
  app.get("/api/fund-history/link/preview", async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res);
    if (!tenantId || !await checkTenantRole(req, res, tenantId, "analyst")) return;
    try {
      const result = await withTenantDbContext((req.user as any).id, tenantId, async tx => {
        const positions = await loadFundLinkPositions(tx, tenantId);
        const trades = selectCurrentLedgerVersions(await storage.getTradeTransactions(tenantId, tx));
        const targets = [];
        for (const target of positions.filter(p => /\bCAS\b/i.test(p.sourceName || ""))) {
          const candidates = await reviewFundLinks(tx, tenantId, target.id, positions, trades);
          if (candidates.length) targets.push({ ...target, candidates });
        }
        return { targets };
      });
      res.setHeader("Cache-Control", "private, no-store");
      res.json(result);
    } catch (error) {
      res.status(400).json({ message: error instanceof Error ? error.message : "The holdings could not be reviewed." });
    }
  });
  app.post("/api/fund-history/link", async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res);
    if (!tenantId || !await checkTenantRole(req, res, tenantId, "analyst")) return;
    try {
      const { sourceHoldingId, targetHoldingId, receipt, verified } = req.body || {};
      if (verified !== true || typeof sourceHoldingId !== "string" ||
          typeof targetHoldingId !== "string" || typeof receipt !== "string")
        throw new Error("Review and confirm the exact source and destination holdings first.");
      const result = await withTenantDbContext((req.user as any).id, tenantId, tx =>
        confirmFundLink(tx, tenantId, (req.user as any).id, sourceHoldingId, targetHoldingId, receipt));
      res.setHeader("Cache-Control", "private, no-store");
      res.json(result);
    } catch (error) {
      res.status(400).json({ message: error instanceof Error ? error.message : "The link was not saved." });
    }
  });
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

  const replacementUpload = multer({ storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 4 } });
  for (const stage of ["preview", "confirm"] as const) {
    app.post(`/api/fund-history/replace/${stage}`, async (req, res, next) => {
      const tenantId = await resolveActiveTenantId(req, res);
      if (!tenantId || !await checkTenantRole(req, res, tenantId, "analyst")) return;
      res.locals.replacementTenant = tenantId;
      replacementUpload.single("file")(req, res, error => {
        if (error) {
          res.status(400).json({ message: "Upload one Kotak Flexi Cap Excel history file, no larger than 5 MB." });
          return;
        }
        next();
      });
    }, async (req, res) => {
      try {
        if (!req.file || !/\.xlsx$/i.test(req.file.originalname))
          throw new Error("Choose the Kotak Flexi Cap .xlsx transaction history workbook.");
        const holdingId = typeof req.body.holdingId === "string" ? req.body.holdingId : undefined;
        const source = parseFundHistory(req.file.buffer, req.file.originalname, {
          maxRelativeAmountDeviation: 0.001,
        });
        const tenantId = res.locals.replacementTenant as string;
        const userId = (req.user as any).id as string;
        const result = await withTenantDbContext(userId, tenantId, async tx => {
          if (stage === "preview") {
            const review = await reviewKotakFlexiHistoryReplacement(tx, tenantId, userId, source, holdingId);
            const { oldTransactionIds: _oldTransactionIds, ...publicReview } = review;
            return publicReview;
          }
          if (!holdingId || typeof req.body.receipt !== "string")
            throw new Error("Review and select the exact Kotak Flexi Cap holding before replacing history.");
          return confirmKotakFlexiHistoryReplacement(
            tx, tenantId, userId, source, holdingId, req.body.receipt,
            req.body.verified === "true",
          );
        });
        res.setHeader("Cache-Control", "private, no-store");
        res.json(result);
      } catch (error) {
        res.status(error instanceof FundHistoryReplacementConflict ? 409 : 400).json({
          message: error instanceof Error ? error.message : "Kotak Flexi Cap history replacement failed. Nothing was changed.",
        });
      }
    });
  }
}
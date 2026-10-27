import type { Express } from "express";
import multer from "multer";
import { createHash } from "node:crypto";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { bankCashAccounts, bankCashStatementImports, entities, equityLineHoldings } from "@shared/schema";
import { mergeBankHistory, compareBankHistory } from "@shared/bank-statement-history";
import { resolveActiveTenantId, checkTenantRole, withBankCashTenantDbContext, withTenantDbContext } from "./tenantContext";
import { parseKotakBankHistories } from "./kotak-bank-history-parser";
import { normalizedBankNumber, storeBankHistoryBatch, type BankHistoryUpload } from "./bank-history-store";
import { importNamesEqual } from "@shared/import-name-matching";
import { optimizeBankPdfs } from "./bank-pdf-retention";
import { retainedBankPdfReplacement } from "@shared/bank-pdf-retention";
import { bankBalanceAsOf, bankRunningStatementCsv, buildBankRunningStatement } from "@shared/bank-running-statement";
import { bankCashSnapshot } from "./bank-cash-snapshot";
import { ReportDiscrepancyReviewRequired } from "./report-discrepancy-review";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 12, fields: 4 } });
const param = (value: string | string[]) => Array.isArray(value) ? value[0] : value;

export function registerBankHistoryRoutes(app: Express) {
  app.get("/api/bank-cash/snapshot", async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    try {
      const result = await withBankCashTenantDbContext((req.user as any).id, tenantId, tx =>
        bankCashSnapshot(tx, tenantId, {
          asOf: req.query.asOf ? String(req.query.asOf) : undefined,
          from: req.query.from ? String(req.query.from) : undefined,
          to: req.query.to ? String(req.query.to) : undefined,
        }));
      res.setHeader("Cache-Control", "private, no-store");
      res.json(result);
    } catch (error) {
      res.status(400).json({ message: error instanceof Error ? error.message : "Bank cash snapshot unavailable." });
    }
  });
  app.get("/api/bank-cash/:id/running-statement.csv", async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    try {
      const result = await withBankCashTenantDbContext((req.user as any).id, tenantId, async tx => {
        const accountId = param(req.params.id);
        const [account] = await tx.select({ accountNumber: bankCashAccounts.accountNumber, currency: bankCashAccounts.currency })
          .from(bankCashAccounts).where(and(eq(bankCashAccounts.id, accountId), eq(bankCashAccounts.tenantId, tenantId)));
        if (!account) return null;
        const sources = await tx.select({ id: bankCashStatementImports.id, history: bankCashStatementImports.history })
          .from(bankCashStatementImports).where(and(eq(bankCashStatementImports.accountId, accountId), eq(bankCashStatementImports.tenantId, tenantId)));
        const running = buildBankRunningStatement(sources);
        if (!running.sourceCount) throw new Error("No transaction statements have been imported for this account.");
        return bankRunningStatementCsv(account, running);
      });
      if (result === null) { res.status(404).json({ message: "Account not found" }); return; }
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="running-bank-statement.csv"');
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(result);
    } catch (error) { res.status(400).json({ message: error instanceof Error ? error.message : "Running statement unavailable." }); }
  });
  app.get("/api/bank-cash/history-register", async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const sources = await withBankCashTenantDbContext((req.user as any).id, tenantId, tx =>
      tx.select({ id: bankCashStatementImports.id, accountId: bankCashStatementImports.accountId,
        hasFile: sql<boolean>`${bankCashStatementImports.fileData} IS NOT NULL`,
        fileName: bankCashStatementImports.fileName, history: bankCashStatementImports.history })
        .from(bankCashStatementImports).where(eq(bankCashStatementImports.tenantId, tenantId)));
    res.setHeader("Cache-Control", "private, no-store");
    res.json(sources.filter(source => source.history));
  });
  app.post("/api/bank-cash/:id/optimize-pdfs", async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    try {
      const result = await withBankCashTenantDbContext((req.user as any).id, tenantId, async tx => {
        const accountId = param(req.params.id);
        const [account] = await tx.select({ id: bankCashAccounts.id }).from(bankCashAccounts)
          .where(and(eq(bankCashAccounts.id, accountId), eq(bankCashAccounts.tenantId, tenantId)));
        if (!account) return null;
        return optimizeBankPdfs(tx, tenantId, (req.user as any).id, accountId);
      });
      if (!result) { res.status(404).json({ message: "Account not found" }); return; }
      res.setHeader("Cache-Control", "private, no-store");
      res.json(result);
    } catch {
      res.status(400).json({ message: "PDF storage could not be optimized. No files were removed." });
    }
  });
  for (const stage of ["preview", "confirm"] as const) {
    app.post(`/api/bank-cash/history/${stage}`, async (req, res, next) => {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      res.locals.bankHistoryTenant = tenantId;
      upload.array("files", 12)(req, res, error => {
        if (error) { res.status(400).json({ message: "Upload up to 12 PDFs, each no larger than 5 MB." }); return; }
        next();
      });
    }, async (req, res) => {
      try {
        const tenantId = res.locals.bankHistoryTenant as string;
        const userId = (req.user as any).id;
        const files = req.files as Express.Multer.File[];
        if (!files?.length || files.reduce((n, file) => n + file.size, 0) > 30 * 1024 * 1024) {
          throw new Error("Select statements totalling no more than 30 MB.");
        }
        let choices: Array<{ hash: string; accountId?: string; entityId?: string; legacyHoldingId?: string }> = [];
        if (stage === "confirm") {
          choices = JSON.parse(req.body.selections || "[]");
          if (!Array.isArray(choices)) throw new Error("Review every account section before saving.");
        }
        const parsed: BankHistoryUpload[] = [];
        // Parse the uploaded bytes again at confirmation. No client-supplied
        // transactions, balances, or instance-local parse cache are trusted.
        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          const sourceHash = createHash("sha256").update(file.buffer).digest("hex");
          const histories = await parseKotakBankHistories(file.buffer);
          for (const history of histories) {
            // Preserve the historical single-account import key. A multi-account
            // original has one stable import key per account, never one per file.
            const hash = histories.length === 1 ? sourceHash
              : createHash("sha256").update(`${sourceHash}:account:${history.accountNumber}`).digest("hex");
            const choice = choices[parsed.length];
            if (stage === "confirm" && choice?.hash !== hash) throw new Error("The selected files or account sections changed. Review them again.");
            parsed.push({ hash, history, fileData: file.buffer,
              fileName: path.basename(file.originalname).replace(/[\r\n"]/g, "_").slice(0, 255),
              accountId: choice?.accountId, entityId: choice?.entityId, legacyHoldingId: choice?.legacyHoldingId });
          }
        }
        if (parsed.length > 80) throw new Error("Import no more than 80 account sections at a time.");
        if (stage === "confirm" && choices.length !== parsed.length) throw new Error("Review every account section before saving.");
        if (stage === "confirm" && parsed.some(item => item.legacyHoldingId)) {
          await withTenantDbContext(userId, tenantId, async tx => {
            for (const item of parsed.filter(candidate => candidate.legacyHoldingId)) {
              const [legacy] = await tx.select().from(equityLineHoldings).where(and(
                eq(equityLineHoldings.id, item.legacyHoldingId!),
                eq(equityLineHoldings.tenantId, tenantId),
                eq(equityLineHoldings.bucket, "CASH"),
              ));
              const [owner] = item.entityId ? await tx.select().from(entities).where(and(
                eq(entities.id, item.entityId), eq(entities.tenantId, tenantId),
              )) : [];
              if (!legacy || legacy.reclassifiedToFixedIncomeId)
                throw new Error("The selected legacy cash row is not available or was moved to Fixed Income.");
              if (!owner || !importNamesEqual(owner.name, legacy.entityName)) {
                throw new Error("The statement owner does not match the selected legacy cash row.");
              }
              if (!/kotak/i.test(legacy.name)) throw new Error("The selected legacy row is not a Kotak account.");
            }
          });
        }
        const result = await withBankCashTenantDbContext(userId, tenantId, async tx => {
          if (stage === "confirm") return { saved: await storeBankHistoryBatch(tx, tenantId, userId, parsed, {
            token: req.body.discrepancyToken, acknowledged: req.body.acknowledgeDiscrepancies === "true",
          }), fileCount: files.length };
          const accounts = await tx.select().from(bankCashAccounts).where(eq(bankCashAccounts.tenantId, tenantId));
          const imports = await tx.select({ hash: bankCashStatementImports.statementHash, history: bankCashStatementImports.history,
            accountId: bankCashStatementImports.accountId }).from(bankCashStatementImports)
            .where(eq(bankCashStatementImports.tenantId, tenantId));
          const groups = new Map<string, typeof parsed>();
          for (const p of parsed) groups.set(p.history.accountNumber, [...(groups.get(p.history.accountNumber) || []), p]);
          for (const [number, group] of groups) {
            const ids = accounts.filter(a => normalizedBankNumber(a.accountNumber) === number).map(a => a.id);
            mergeBankHistory([...imports.filter(s => ids.includes(s.accountId) && s.history).map(s => s.history!), ...group.map(p => p.history)]);
          }
          return { statements: parsed.map(p => {
            const matches = accounts.filter(a => normalizedBankNumber(a.accountNumber) === p.history.accountNumber && a.currency === p.history.currency);
            return { hash: p.hash, fileName: p.fileName, history: p.history,
              candidateAccountId: matches.length === 1 ? matches[0].id : null,
              duplicate: imports.some(s => s.hash === p.hash && !!s.history) };
          }) };
        });
        res.json(result);
      } catch (error) {
        if (error instanceof ReportDiscrepancyReviewRequired) {
          res.status(409).json({ code: error.code, message: error.message, issues: error.issues, token: error.token }); return;
        }
        res.status(400).json({ message: error instanceof Error ? error.message : "Statement review failed. Nothing was saved." });
      }
    });
  }

  app.get("/api/bank-cash/:id/history", async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    try {
      const result = await withBankCashTenantDbContext((req.user as any).id, tenantId, async tx => {
        const accountId = param(req.params.id);
        const [account] = await tx.select({ id: bankCashAccounts.id }).from(bankCashAccounts)
          .where(and(eq(bankCashAccounts.id, accountId), eq(bankCashAccounts.tenantId, tenantId)));
        if (!account) return null;
        const sources = await tx.select({
          id: bankCashStatementImports.id, fileName: bankCashStatementImports.fileName,
          history: bankCashStatementImports.history, createdAt: bankCashStatementImports.createdAt,
          hasFile: sql<boolean>`${bankCashStatementImports.fileData} IS NOT NULL`,
        }).from(bankCashStatementImports).where(and(
          eq(bankCashStatementImports.tenantId, tenantId), eq(bankCashStatementImports.accountId, accountId),
        ));
        const statements = sources.flatMap(s => s.history ? [s.history] : []);
        const running = buildBankRunningStatement(sources);
        const to = String(req.query.to || running.completeThrough || new Date().toISOString().slice(0, 10));
        const from = String(req.query.from || running.coverage[0]?.startDate || to);
        const asOf = String(req.query.asOf || to);
        return { sources: sources.map(source => ({
          ...source, replacementStatementId: retainedBankPdfReplacement(source, sources),
        })), transactions: running.transactions, running, dates: { from, to, asOf },
          asOf: bankBalanceAsOf(sources, asOf),
          comparison: compareBankHistory(statements, from, to) };
      });
      if (!result) { res.status(404).json({ message: "Account not found" }); return; }
      res.setHeader("Cache-Control", "private, no-store");
      res.json(result);
    } catch (error) { res.status(400).json({ message: error instanceof Error ? error.message : "Could not load history" }); }
  });

  app.get("/api/bank-cash/:id/statements/:statementId", async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    res.setHeader("Cache-Control", "private, no-store");
    const statement = await withBankCashTenantDbContext((req.user as any).id, tenantId, async tx => {
      const [row] = await tx.select({ fileData: bankCashStatementImports.fileData, fileName: bankCashStatementImports.fileName,
        history: bankCashStatementImports.history })
        .from(bankCashStatementImports).where(and(eq(bankCashStatementImports.tenantId, tenantId),
          eq(bankCashStatementImports.accountId, param(req.params.id)),
          eq(bankCashStatementImports.id, param(req.params.statementId))));
      return row;
    });
    if (statement?.history?.pdfRetention && !statement.fileData) {
      res.status(410).json({ message: "This original PDF was removed after verified full replacement coverage. Its transactions and audit record are retained. Open account history to view the retained replacement." });
      return;
    }
    if (!statement?.fileData) { res.status(404).json({ message: "Stored statement not found" }); return; }
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "sandbox");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `${req.query.download === "1" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(statement.fileName || "statement.pdf")}`);
    res.send(statement.fileData);
  });
}
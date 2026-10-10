import type { Express, Request } from "express";
import { sql } from "drizzle-orm";
import { resolveActiveTenantId, checkTenantRole, withTenantDbContext } from "./tenantContext";
import { overlayHoldingRows } from "./holding-corrections";
import { resolveStockLedgerSnapshotLinks } from "./stock-ledger-snapshot-links";
import {
  acquireStockHistoryLock, loadStockHistoryLocks, lockForHolding,
  lockableStockHistory, saveStockHistoryLock, StockHistoryLockedError,
} from "./stock-history-locks";
import type { IStorage } from "./storage";
import { isReviewedIrbPortfolio } from "./reviewed-irb-history";

export function registerStockHistoryLockRoutes(app: Express, storage: IStorage, userId: (req: Request) => string) {
  const path = "/api/portfolios/:portfolioId/snapshots/:snapshotId/holdings/:holdingId/history-lock";
  for (const method of ["get", "post"] as const) app[method](path, async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (method === "post" && !await checkTenantRole(req, res, tenantId, "analyst")) return;
    try {
      const status = await withTenantDbContext(userId(req), tenantId, async tx => {
        if (method === "post") {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"holding-correction:" + tenantId + ":equity_holding:" + String(req.params.holdingId)}))`);
          await acquireStockHistoryLock(tx, tenantId);
        }
        const portfolio = await storage.getPortfolioForTenant(String(req.params.portfolioId), tenantId, tx);
        if (!portfolio || (portfolio.type !== "DIRECT_EQUITY" && !isReviewedIrbPortfolio(portfolio, tenantId))) {
          throw new StockHistoryLockedError("Protected investment portfolio not found.");
        }
        const snapshot = await storage.getSnapshot(String(req.params.snapshotId));
        if (!snapshot || snapshot.portfolioId !== portfolio.id) throw new StockHistoryLockedError("Snapshot does not belong to this portfolio.");
        const source = (await storage.getHoldingsBySnapshot(snapshot.id, tx))
          .find(row => row.id === req.params.holdingId);
        if (!source) throw new StockHistoryLockedError("Holding not found in this snapshot.");
        const [effective] = await overlayHoldingRows(tx, tenantId, "equity_holding", [source]);
        if ((effective.rawRowJson as any)?.__removedDirectStock) throw new StockHistoryLockedError("Removed positions cannot be protected as current holdings.");
        const holding = { ...effective, portfolioId: portfolio.id,
          entityId: effective.entityId || portfolio.entityId || null, currency: effective.currency || portfolio.currency || "INR" };
        const raw = await storage.getTradeTransactions(tenantId, tx);
        const linked = await resolveStockLedgerSnapshotLinks(tx, tenantId, [holding], raw);
        const existing = lockForHolding(await loadStockHistoryLocks(tx, tenantId), holding);
        const review = lockableStockHistory(holding, linked);
        let lock = existing;
        if (method === "post" && !existing) {
          const expected = req.body?.expectedActiveTransactionIds;
          const actual = review.rows.map(row => row.id).sort();
          if (!Array.isArray(expected) || expected.some(id => typeof id !== "string")
            || JSON.stringify([...new Set(expected)].sort()) !== JSON.stringify(actual)) {
            throw new StockHistoryLockedError("Saved history changed. Review the current records before protecting them.");
          }
          lock = await saveStockHistoryLock(tx, tenantId, userId(req), holding, linked);
        }
        return { locked: !!lock, version: lock?.version || 0, throughDate: lock?.throughDate,
          confirmedAt: lock?.confirmedAt, canLock: !lock && review.canLock, reason: review.reason,
          activeTransactionIds: review.rows.map(row => row.id).sort() };
      });
      res.json(status);
    } catch (error) {
      if (error instanceof StockHistoryLockedError) { res.status(error.status).json({ message: error.message }); return; }
      console.error("[stock-history-lock] Request failed", { errorClass: error instanceof Error ? error.name : "unknown" });
      res.status(500).json({ message: "History protection could not be read or saved. No financial changes were made." });
    }
  });
}

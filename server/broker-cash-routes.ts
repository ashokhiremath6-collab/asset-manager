import type { Express } from "express";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { bankCashBalances, brokerCashAccounts, brokerCashTransfers, entities } from "@shared/schema";
import { brokerDate, brokerOpeningSchema, brokerTransferSchema, moneyPaise } from "@shared/broker-cash";
import { resolveActiveTenantId, checkTenantRole, withTenantDbContext } from "./tenantContext";
import { brokerAudit, brokerToday, loadBrokerCashView, lockBrokerAccount, postBrokerBankLeg } from "./broker-cash";

export function registerBrokerCashRoutes(app: Express) {
  app.get("/api/kotak-securities", async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    try {
      res.setHeader("Cache-Control", "private, no-store");
      res.json(await withTenantDbContext((req.user as any).id, tenantId, tx => loadBrokerCashView(tx, tenantId)));
    } catch {
      res.status(503).json({ message: "Kotak Securities balances are unavailable. No balance has been substituted." });
    }
  });
  app.post("/api/kotak-securities/opening", async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const parsed = brokerOpeningSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ message: parsed.error.issues[0].message }); return; }
    try {
      const userId = (req.user as any).id;
      const result = await withTenantDbContext(userId, tenantId, async tx => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${tenantId + ":broker-opening"}))`);
        const existing = await tx.select().from(brokerCashAccounts).where(eq(brokerCashAccounts.tenantId, tenantId));
        const owners = await tx.select({ id: entities.id }).from(entities).where(eq(entities.tenantId, tenantId));
        const codes = new Set(existing.map(row => row.tradingCode));
        const entityIds = new Set(existing.map(row => row.entityId));
        for (const account of parsed.data.accounts) {
          if (account.openingDate > brokerToday()) throw new Error("Opening balance date cannot be in the future.");
          if (!owners.some(owner => owner.id === account.entityId)) throw new Error("Choose an entity in this workspace.");
          if (codes.has(account.tradingCode) || entityIds.has(account.entityId)) {
            throw new Error("This entity or trading code already has a Kotak account. Opening balances cannot overwrite an existing account.");
          }
          codes.add(account.tradingCode); entityIds.add(account.entityId);
          const [saved] = await tx.insert(brokerCashAccounts).values({ ...account, tenantId, createdBy: userId }).returning();
          await brokerAudit(tx, tenantId, userId, saved.id, "Opening broker cash balance recorded", account);
        }
        return loadBrokerCashView(tx, tenantId);
      });
      res.json(result);
    } catch (error) { res.status(409).json({ message: error instanceof Error ? error.message : "Opening accounts could not be saved." }); }
  });
  app.post("/api/kotak-securities/transfers", async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const parsed = brokerTransferSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ message: parsed.error.issues[0].message }); return; }
    try {
      const data = parsed.data, userId = (req.user as any).id;
      const result = await withTenantDbContext(userId, tenantId, async tx => {
        const account = await lockBrokerAccount(tx, tenantId, data.accountId);
        const [prior] = await tx.select().from(brokerCashTransfers).where(and(eq(brokerCashTransfers.tenantId, tenantId),
          eq(brokerCashTransfers.requestId, data.requestId)));
        if (prior) {
          if (prior.accountId !== data.accountId || prior.bankAccountId !== data.bankAccountId ||
            prior.date !== data.date || prior.direction !== data.direction || moneyPaise(prior.amount) !== moneyPaise(data.amount) ||
            prior.reference !== data.reference || prior.bankAlreadyIncluded !== data.bankAlreadyIncluded) {
            throw new Error("This request was already used for a different transfer. Refresh before entering a new transfer.");
          }
          return loadBrokerCashView(tx, tenantId);
        }
        if (data.date <= account.openingDate) throw new Error("This transfer is already covered by the opening-date boundary. Enter only transfers after the opening date.");
        if (data.date > brokerToday()) throw new Error("Record the transfer when it actually happens, not in advance.");
        const [duplicate] = await tx.select().from(brokerCashTransfers).where(and(eq(brokerCashTransfers.tenantId, tenantId),
          eq(brokerCashTransfers.accountId, data.accountId), eq(brokerCashTransfers.reference, data.reference)));
        if (duplicate) throw new Error("This transfer reference has already been recorded. Check the existing entry to avoid a duplicate.");
        const delta = moneyPaise(data.amount) * (data.direction === "TO_BANK" ? 1n : -1n);
        const bankBalanceId = await postBrokerBankLeg(tx, tenantId, data.bankAccountId, account.entityId,
          data.date, delta, data.bankAlreadyIncluded, data.expectedBankBalanceId);
        const { expectedBankBalanceId: _reviewedBalance, ...transferData } = data;
        const [transfer] = await tx.insert(brokerCashTransfers).values({ ...transferData,
          tenantId, createdBy: userId, bankBalanceId }).returning();
        await brokerAudit(tx, tenantId, userId, transfer.id, "Broker / bank transfer recorded", {
          ...data, tradingCode: account.tradingCode, entityId: account.entityId, bankBalanceId });
        return loadBrokerCashView(tx, tenantId);
      });
      res.json(result);
    } catch (error) { res.status(409).json({ message: error instanceof Error ? error.message : "Transfer could not be saved. No partial transfer was recorded." }); }
  });
  app.post("/api/kotak-securities/transfers/:id/reverse", async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "owner")) return;
    const parsed = z.object({ requestId: z.string().uuid(), reason: z.string().trim().min(5).max(500),
      date: brokerDate.optional() }).strict().safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ message: "Enter a reason for reversing this transfer." }); return; }
    try {
      const userId = (req.user as any).id, id = String(req.params.id);
      const result = await withTenantDbContext(userId, tenantId, async tx => {
        const [transfer] = await tx.select().from(brokerCashTransfers).where(and(eq(brokerCashTransfers.tenantId, tenantId),
          eq(brokerCashTransfers.id, id)));
        if (!transfer || transfer.reversalOf) throw new Error("Original transfer not found.");
        const account = await lockBrokerAccount(tx, tenantId, transfer.accountId);
        const [prior] = await tx.select().from(brokerCashTransfers).where(and(eq(brokerCashTransfers.tenantId, tenantId),
          eq(brokerCashTransfers.reversalOf, id)));
        if (prior) throw new Error("This transfer has already been reversed.");
        // Reverse the erroneous entry at its evidence date. Do not silently
        // alter a later authoritative bank statement: it requires review.
        const [balance] = await tx.select().from(bankCashBalances).where(and(eq(bankCashBalances.tenantId, tenantId),
          eq(bankCashBalances.id, transfer.bankBalanceId || "")));
        if (!balance) throw new Error("The linked bank-balance evidence is unavailable; this transfer cannot be reversed automatically.");
        if (transfer.bankAlreadyIncluded) throw new Error("This transfer was already included in a bank statement. Correct the linked evidence before reversing it.");
        const bankBalanceId = await postBrokerBankLeg(tx, tenantId, transfer.bankAccountId, account.entityId,
          transfer.date, moneyPaise(transfer.amount) * (transfer.direction === "TO_BANK" ? -1n : 1n), false, balance.id);
        const [reversal] = await tx.insert(brokerCashTransfers).values({
          tenantId, accountId: transfer.accountId, bankAccountId: transfer.bankAccountId,
          date: transfer.date, direction: transfer.direction === "TO_BANK" ? "FROM_BANK" : "TO_BANK",
          amount: transfer.amount, reference: `Reversal ${transfer.id}`, requestId: parsed.data.requestId,
          bankAlreadyIncluded: false, bankBalanceId, reversalOf: id, createdBy: userId,
        }).returning();
        await brokerAudit(tx, tenantId, userId, reversal.id, "Broker / bank transfer reversed",
          { originalTransferId: id, reason: parsed.data.reason, amount: transfer.amount });
        return loadBrokerCashView(tx, tenantId);
      });
      res.json(result);
    } catch (error) { res.status(409).json({ message: error instanceof Error ? error.message : "Transfer reversal failed." }); }
  });
}

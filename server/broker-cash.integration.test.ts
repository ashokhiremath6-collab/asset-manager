import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { createServer } from "node:http";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { storage } from "./storage";
import { registerBrokerCashRoutes } from "./broker-cash-routes";
import { auditLogs, bankCashAccounts, bankCashBalances, brokerCashTransfers, entities, tenantMembers, tenants, users } from "@shared/schema";

test("broker register HTTP: atomic opening, same-entity transfers, retries, reversals, audit and tenant/role boundaries", async () => {
  const rollback = new Error("synthetic fixture rollback");
  const actor = randomUUID(), tenant = randomUUID(), otherTenant = randomUUID(), owner = randomUUID(), otherOwner = randomUUID();
  let server: ReturnType<typeof createServer> | undefined;
  try {
    await assert.rejects(db.transaction(async tx => {
      await tx.insert(users).values({ id: actor, username: `broker-fixture-${actor}`, password: "synthetic-only" });
      await tx.insert(tenants).values([{ id: tenant, name: "Broker test", slug: tenant },
        { id: otherTenant, name: "Other", slug: otherTenant }]);
      await tx.insert(tenantMembers).values({ userId: actor, tenantId: tenant, role: "owner", status: "active" });
      await tx.execute(sql`SELECT set_config('app.active_tenant_id',${tenant},true), set_config('app.current_user_id',${actor},true)`);
      await tx.insert(entities).values([{ id: owner, tenantId: tenant, name: "Synthetic Owner" },
        { id: otherOwner, tenantId: tenant, name: "Other Owner" }]);
      const [bank] = await tx.insert(bankCashAccounts).values({ tenantId: tenant, entityId: owner, bankName: "Synthetic bank",
        currency: "INR", createdBy: actor }).returning();
      const [otherBank] = await tx.insert(bankCashAccounts).values({ tenantId: tenant, entityId: otherOwner, bankName: "Other bank",
        currency: "INR", createdBy: actor }).returning();
      const [bankBalance] = await tx.insert(bankCashBalances).values({ tenantId: tenant, accountId: bank.id,
        balanceDate: "2026-11-01", latestBalance: "10000.00", source: "fixture" }).returning();
      let role = "owner", activeTenant = tenant;
      mock.method(storage, "getTenantsForUser", async () => [{ id: activeTenant }]);
      mock.method(storage, "getTenantMember", async () => ({ role, status: "active" }));
      // Each HTTP write still uses a real PostgreSQL transaction/savepoint.
      // The surrounding transaction is rolled back, including all fixtures.
      mock.method(db, "transaction", (callback: any) => tx.transaction(callback));
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => { req.user = { id: actor } as any; req.isAuthenticated = (() => true) as any; next(); });
      registerBrokerCashRoutes(app);
      server = createServer(app);
      await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
      const base = `http://127.0.0.1:${(server.address() as any).port}/api/kotak-securities`;
      const post = async (path: string, body: any) => {
        const response = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        return { status: response.status, body: await response.json() as any };
      };
      const opening = { entityId: owner, tradingCode: "TEST1", openingDate: "2026-11-01", openingBalance: "50000.55", includeManualTrades: true };
      const badBatch = await post("/opening", { accounts: [opening, opening] });
      assert.equal(badBatch.status, 409);
      assert.equal((await (await fetch(base)).json() as any).accounts.length, 0, "the first row rolls back when a later row fails");
      const opened = await post("/opening", { accounts: [opening] });
      assert.equal(opened.status, 200);
      const account = opened.body.accounts[0];
      assert.equal(account.balance, "50000.55");
      assert.equal((await post("/opening", { accounts: [opening] })).status, 409, "opening cannot overwrite an account");
      const transfer = { requestId: randomUUID(), accountId: account.id, bankAccountId: bank.id,
        expectedBankBalanceId: bankBalance.id, date: "2026-11-10", amount: "1000.55", direction: "TO_BANK",
        reference: "SYNTHETIC-UTR-1", bankAlreadyIncluded: false };
      assert.equal((await post("/transfers", { ...transfer, bankAccountId: otherBank.id })).status, 409);
      assert.equal((await post("/transfers", { ...transfer, date: "2026-11-01" })).status, 409);
      const saved = await post("/transfers", transfer);
      assert.equal(saved.status, 200, JSON.stringify(saved.body));
      assert.equal(saved.body.accounts[0].balance, "49000.00");
      assert.equal(saved.body.banks.find((b: any) => b.id === bank.id).balance, "11000.55");
      assert.equal((await post("/transfers", transfer)).status, 200, "same request is idempotent");
      assert.equal((await post("/transfers", { ...transfer, amount: "2000.00" })).status, 409, "request cannot be reused with different economics");
      assert.equal((await post("/transfers", { ...transfer, requestId: randomUUID() })).status, 409, "reference prevents a second posting");
      const transfers = await tx.select().from(brokerCashTransfers).where(eq(brokerCashTransfers.tenantId, tenant));
      assert.equal(transfers.length, 1);
      role = "viewer";
      assert.equal((await post("/transfers", { ...transfer, reference: "VIEWER" })).status, 403);
      role = "analyst";
      assert.equal((await post(`/transfers/${transfers[0].id}/reverse`, { requestId: randomUUID(), reason: "Synthetic correction" })).status, 403);
      role = "owner";
      const reversalBody = { requestId: randomUUID(), reason: "Synthetic correction" };
      const reversed = await post(`/transfers/${transfers[0].id}/reverse`, reversalBody);
      assert.equal(reversed.status, 200, JSON.stringify(reversed.body));
      assert.equal(reversed.body.accounts[0].balance, "50000.55");
      assert.equal(reversed.body.banks.find((b: any) => b.id === bank.id).balance, "10000.00");
      assert.equal((await post(`/transfers/${transfers[0].id}/reverse`, reversalBody)).status, 409);
      const latestBank = reversed.body.banks.find((b: any) => b.id === bank.id);
      const funded = await post("/transfers", { ...transfer, requestId: randomUUID(), reference: "FUNDING-2",
        direction: "FROM_BANK", amount: "500.25", expectedBankBalanceId: latestBank.balanceId });
      assert.equal(funded.status, 200);
      assert.equal(funded.body.accounts[0].balance, "50500.80");
      assert.equal(funded.body.banks.find((b: any) => b.id === bank.id).balance, "9499.75");
      const included = await post("/transfers", { ...transfer, requestId: randomUUID(), reference: "ALREADY-IN-BANK",
        amount: "100", bankAlreadyIncluded: true,
        expectedBankBalanceId: funded.body.banks.find((b: any) => b.id === bank.id).balanceId });
      assert.equal(included.status, 200);
      assert.equal(included.body.accounts[0].balance, "50400.80");
      assert.equal(included.body.banks.find((b: any) => b.id === bank.id).balance, "9499.75", "already-included bank cash is not posted twice");
      const receipts = await tx.select().from(auditLogs).where(and(eq(auditLogs.tenantId, tenant), eq(auditLogs.entityType, "Kotak Securities")));
      assert.equal(receipts.length, 5);
      assert.ok(receipts.every(receipt => receipt.actorUserId === actor));
      activeTenant = otherTenant;
      const hidden = await (await fetch(base)).json() as any;
      assert.deepEqual(hidden.accounts, []);
      assert.deepEqual(hidden.banks, []);
      assert.equal((await post("/transfers", { ...transfer, requestId: randomUUID() })).status, 409);
      activeTenant = tenant;
      mock.restoreAll();
      throw rollback;
    }), error => error === rollback);
  } finally {
    mock.restoreAll();
    if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server!.close(() => resolve())); }
    await pool.end();
  }
});

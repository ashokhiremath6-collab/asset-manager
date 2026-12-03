import test, { after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "./db";
import * as s from "@shared/schema";
import { registerSipScheduleRoutes } from "./sip-schedule-routes";

after(() => pool.end());
test("SIP API persists mandates, rejects duplicate/stale/foreign writes and keeps viewers read-only", async () => {
  const tag = `sip-api-${randomUUID()}`;
  const users = await db.insert(s.users).values(
    ["writer", "viewer", "other"].map(kind => ({ username: `${tag}-${kind}`, password: "test-fixture-only" }))).returning();
  const tenants = await db.insert(s.tenants).values(
    ["a", "b"].map(kind => ({ name: `${tag}-${kind}`, slug: `${tag}-${kind}` }))).returning();
  const owners = await db.insert(s.entities).values(tenants.map(tenant => ({
    tenantId: tenant.id, name: tag, type: "INDIVIDUAL",
  }))).returning();
  await db.insert(s.tenantMembers).values([
    { tenantId: tenants[0].id, userId: users[0].id, role: "analyst", status: "active" },
    { tenantId: tenants[0].id, userId: users[1].id, role: "viewer", status: "active" },
    { tenantId: tenants[1].id, userId: users[2].id, role: "analyst", status: "active" },
  ]);
  const [book] = await db.insert(s.portfolios).values({
    tenantId: tenants[0].id, entityId: owners[0].id, name: tag, type: "MUTUAL_FUND", currency: "INR",
  }).returning();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const actor = users.find(user => user.id === req.headers["x-test-user"]);
    (req as any).user = actor;
    (req as any).isAuthenticated = () => !!actor;
    next();
  });
  registerSipScheduleRoutes(app);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const port = (server.address() as any).port;
  const request = async (user: number | null, path = "", method = "GET", body?: unknown) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/sip-schedules${path}`, {
      method, headers: { ...(user != null ? { "x-test-user": users[user].id } : {}), "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  };
  try {
    const input = { entityId: owners[0].id, beneficiaryName: "  Example Beneficiary  ", schemeName: "Example Regular Growth", isin: "INF000000001",
      folio: "TEST123", plan: "REGULAR", option: "GROWTH", amount: 2000,
      dayOfMonth: 5, startDate: "2026-10-01", endDate: null, graceDays: 7 };
    assert.equal((await request(null)).status, 401);
    assert.equal((await request(1, "", "POST", input)).status, 403);
    assert.equal((await request(0, "", "POST", { ...input, entityId: owners[1].id })).status, 400);
    assert.equal((await request(0, "", "POST", { ...input, tenantId: tenants[1].id })).status, 400);
    const created = await request(0, "", "POST", input);
    assert.equal(created.status, 201);
    assert.equal(created.body.tenantId, tenants[0].id);
    assert.equal(created.body.beneficiaryName, "Example Beneficiary");
    assert.equal(created.body.entityId, owners[0].id);
    assert.equal((await request(0, "", "POST", input)).status, 400);
    const foreign = await request(2);
    assert.equal(foreign.status, 200);
    assert.equal(foreign.body.schedules.length, 0);
    const id = created.body.id;
    assert.equal((await request(2, `/${id}`, "PATCH", { version: 1, amount: 3000 })).status, 404);
    const paused = await request(0, `/${id}`, "PATCH", { version: 1, status: "PAUSED" });
    assert.equal(paused.status, 200);
    assert.equal(paused.body.version, 2);
    assert.equal(paused.body.audit.length, 2);
    assert.equal((await request(0, `/${id}`, "PATCH", { version: 1, amount: 3000 })).status, 409);
    assert.equal((await request(1, `/${id}`, "PATCH", { version: 2, amount: 3000 })).status, 403);
    const listing = await request(1);
    assert.equal(listing.body.canEdit, false);
    assert.equal(listing.body.schedules.length, 1);
    assert.equal(listing.body.schedules[0].beneficiaryName, "Example Beneficiary");
    assert.ok(listing.body.schedules[0].instalments.every((row: any) => row.transactions.length === 0));
    assert.equal((await request(0, `/${id}/matches`, "POST", {
      version: 2, month: "2026-10", tradeId: "not-a-recorded-trade", fingerprint: "forged", verified: true,
    })).status, 409);
    await db.insert(s.tradeTransactions).values({
      tenantId: tenants[0].id, portfolioId: book.id, portfolioName: book.name, portfolioType: book.type,
      entityId: owners[0].id, name: input.schemeName, isin: input.isin, accountId: input.folio,
      action: "BUY", assetType: "mutual_fund", amount: 1999.9, quantity: 20, price: 99.995,
      currency: "INR", tradeDate: "2026-10-05", entryMode: "HISTORY_ONLY",
    });
    const review = await request(0);
    const october = review.body.schedules[0].instalments.find((row: any) => row.month === "2026-10");
    assert.equal(october.status, "REVIEW");
    const purchase = october.transactions[0];
    const decision = { version: 2, month: "2026-10", tradeId: purchase.id, fingerprint: purchase.fingerprint, verified: true };
    assert.equal((await request(1, `/${id}/matches`, "POST", decision)).status, 403);
    assert.equal((await request(0, `/${id}/matches`, "POST", { ...decision, fingerprint: "tampered" })).status, 409);
    assert.equal((await request(0, `/${id}/matches`, "POST", decision)).status, 200);
    const confirmed = await request(0);
    assert.equal(confirmed.body.schedules[0].instalments.find((row: any) => row.month === "2026-10").status, "CONFIRMED");
    const changedBeneficiary = await request(0, `/${id}`, "PATCH", { version: 3, beneficiaryName: "  Updated Beneficiary  " });
    assert.equal(changedBeneficiary.status, 200);
    assert.equal(changedBeneficiary.body.beneficiaryName, "Updated Beneficiary");
    assert.equal(changedBeneficiary.body.entityId, input.entityId);
    assert.equal(changedBeneficiary.body.amount, input.amount);
    assert.equal(changedBeneficiary.body.audit.at(-1).before.beneficiaryName, "Example Beneficiary");
    assert.equal(changedBeneficiary.body.audit.at(-1).after.beneficiaryName, "Updated Beneficiary");
    const afterBeneficiaryEdit = await request(0);
    assert.equal(afterBeneficiaryEdit.body.schedules[0].beneficiaryName, "Updated Beneficiary");
    assert.equal(afterBeneficiaryEdit.body.schedules[0].instalments.find((row: any) => row.month === "2026-10").status, "CONFIRMED");
    const cleared = await request(0, `/${id}`, "PATCH", { version: 4, beneficiaryName: " " });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.beneficiaryName, null);
    assert.equal((await request(0)).body.schedules[0].beneficiaryName, null);
    const retained = await db.select().from(s.tradeTransactions).where(eq(s.tradeTransactions.portfolioId, book.id));
    assert.equal(retained.length, 1);
    assert.equal(retained[0].quantity, 20, "review never reposts the purchase");
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await db.delete(s.sipSchedules).where(inArray(s.sipSchedules.tenantId, tenants.map(row => row.id)));
    await db.delete(s.tradeTransactions).where(eq(s.tradeTransactions.portfolioId, book.id));
    await db.delete(s.portfolios).where(eq(s.portfolios.id, book.id));
    await db.delete(s.entities).where(inArray(s.entities.id, owners.map(row => row.id)));
    await db.delete(s.tenantMembers).where(inArray(s.tenantMembers.tenantId, tenants.map(row => row.id)));
    await db.delete(s.tenants).where(inArray(s.tenants.id, tenants.map(row => row.id)));
    await db.delete(s.users).where(inArray(s.users.id, users.map(row => row.id)));
  }
});

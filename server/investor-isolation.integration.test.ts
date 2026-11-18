import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import session from "express-session";
import passport from "passport";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "./db";
import { setupAuth, hashPassword } from "./auth";
import { registerInvestorAccessRoutes } from "./investor-access";
import { investorApiBoundary, investorOwnsRow } from "./investor-access-policy";
import { withTenantDbContext } from "./tenantContext";
import { entities, investorAccessLinks, privateInvestments, tenantMembers, tenants, users } from "@shared/schema";
import { runInvestorAccessChecks } from "@shared/investor-access-checks";

// A dedicated loopback-only HTTP harness. Authentication, the deny boundary,
// investor routes, tenant contexts and portfolio reader are production code.
// No test headers, impersonation routes or test accounts enter the running app.
// Synthetic fixtures are the ONLY rows inserted/removed; no schema changes.
test("restricted investor access across two owners and two workspaces", { timeout: 120000 }, async t => {
  assert.notEqual(process.env.NODE_ENV, "production", "Run this fixture suite in development, never in a published process.");
  const role = await db.execute(sql`SELECT rolsuper OR rolbypassrls AS bypass FROM pg_roles WHERE rolname = current_user`);
  assert.equal(role.rows[0]?.bypass, true, "Fixture setup/cleanup requires the development database test role; do not weaken production RLS.");
  const tag = `isolation-test-${randomUUID()}`;
  const tenantIds = [randomUUID(), randomUUID()];
  const userIds = Array.from({ length: 5 }, () => randomUUID());
  const entityIds = Array.from({ length: 3 }, () => randomUUID());
  const linkIds = Array.from({ length: 3 }, () => randomUUID());
  const password = randomUUID();
  const hash = await hashPassword(password);
  let server: ReturnType<ReturnType<typeof express>["listen"]> | undefined;
  let origin = "";
  const call = async (path: string, cookie = "", method = "GET", body?: unknown) =>
    fetch(`${origin}${path}`, {
      method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined, redirect: "manual",
      signal: AbortSignal.timeout(15000),
    });
  const login = async (index: number) => {
    const response = await call("/api/login", "", "POST", { username: `${tag}-${index}`, password });
    assert.equal(response.status, 200);
    const cookie = response.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie, "A real Passport session must be created");
    return cookie;
  };
  try {
    await db.transaction(async tx => {
      await tx.insert(tenants).values(tenantIds.map((id, i) => ({ id, name: `${tag}-${i}`, slug: `${tag}-${i}` })));
      await tx.insert(users).values(userIds.map((id, i) => ({ id, username: `${tag}-${i}`, password: hash, investorOnly: i >= 2 })));
      await tx.insert(tenantMembers).values([
        { tenantId: tenantIds[0], userId: userIds[0], role: "owner" },
        { tenantId: tenantIds[1], userId: userIds[1], role: "owner" },
      ]);
      await tx.insert(entities).values(entityIds.map((id, i) => ({
        id, tenantId: tenantIds[i === 2 ? 1 : 0], name: `${tag}-owner-${i}`,
      })));
      await tx.insert(privateInvestments).values(entityIds.map((entityId, i) => ({
        entityId, tenantId: tenantIds[i === 2 ? 1 : 0], companyName: `${tag}-asset-${i}`,
        amountInvested: 100 + i, currentValuation: 200 + i,
        notes: "PRIVATE_EVIDENCE_MUST_NOT_LEAVE_SERIALIZER", investmentDate: "2026-01-01",
      })));
      await tx.insert(investorAccessLinks).values(linkIds.map((id, i) => ({
        id, tenantId: tenantIds[i === 2 ? 1 : 0], entityId: entityIds[i],
        createdBy: userIds[i === 2 ? 1 : 0], recipientUserId: userIds[i + 2],
        label: `${tag}-view-${i}`, status: "active",
      })));
    });
    setupAuth();
    const app = express();
    app.use(express.json());
    app.use(session({ secret: randomUUID(), resave: false, saveUninitialized: false }));
    app.use(passport.initialize(), passport.session());
    app.use("/api", investorApiBoundary);
    app.post("/api/login", passport.authenticate("local"), (_req, res) => res.json({ ok: true }));
    app.get("/api/user", (req, res) => req.user
      ? res.json({ id: req.user.id, investorOnly: (req.user as any).investorOnly })
      : res.status(401).json({ message: "Sign in" }));
    app.post("/api/logout", (req, res) => req.logout(error => {
      if (error) return res.status(500).end();
      req.session.destroy(() => res.json({ ok: true }));
    }));
    registerInvestorAccessRoutes(app);
    // A visible failure sentinel: the boundary, not a missing/404 endpoint,
    // must stop forbidden reads and writes. No financial write handler exists.
    app.use("/api", (_req, res) => res.status(200).json({ forbiddenSentinel: true }));
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const adminA = await login(0), adminB = await login(1);
    const investorA = await login(2), otherOwnerA = await login(3), investorB = await login(4);

    await t.test("actual session sees exactly its nonempty owner projection and no raw evidence", async () => {
      for (const [i, cookie] of [investorA, otherOwnerA, investorB].entries()) {
        const response = await call("/api/investor-view", cookie);
        assert.equal(response.status, 200);
        assert.match(response.headers.get("cache-control") || "", /private.*no-store/);
        const body = await response.json();
        assert.equal(body.preview, false);
        assert.deepEqual(body.positions.map((p: any) => p.name), [`${tag}-asset-${i}`]);
        assert.equal(body.positions[0].currentValue, 200 + i);
        assert.ok(!JSON.stringify(body).includes("PRIVATE_EVIDENCE"));
        assert.ok(!JSON.stringify(body).includes("tenantId"));
        assert.ok(!JSON.stringify(body).includes("entityId"));
      }
    });
    await t.test("same-workspace and cross-workspace known links cannot be opened by recipients", async () => {
      for (const link of linkIds.slice(1)) {
        assert.equal((await call(`/api/investor-view/${link}`, investorA)).status, 404);
      }
      assert.equal((await call(`/api/investor-view/${linkIds[0]}`, otherOwnerA)).status, 404);
      assert.equal((await call(`/api/investor-view/${linkIds[0]}`)).status, 401);
      assert.equal((await call(`/api/investor-view/${linkIds[0]}`, adminB)).status, 404);
    });
    await t.test("query/body owner and workspace identifiers never broaden recipient access", async () => {
      const response = await call(`/api/investor-view/${linkIds[0]}?tenantId=${tenantIds[1]}&entityId=${entityIds[2]}&entityIds=&includeUnassigned=1`, investorA);
      assert.equal(response.status, 200);
      assert.deepEqual((await response.json()).positions.map((p: any) => p.name), [`${tag}-asset-0`]);
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        const denied = await call(`/api/private-investments/${entityIds[2]}`, investorA, method, { tenantId: tenantIds[1], entityId: entityIds[2] });
        assert.equal(denied.status, 403);
      }
    });
    await t.test("documents, exports, legacy reads, writes and access management are denied", async () => {
      for (const path of ["/api/dashboard", "/api/entities", "/api/portfolios", "/api/financial-audit",
        `/api/real-estate/${entityIds[2]}/documents/${entityIds[1]}`, `/api/aif/${entityIds[2]}/export`, "/api/workspace/members", "/api/investor-access"]) {
        for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
          assert.equal((await call(path, investorA, method)).status, 403, `${method} ${path}`);
        }
      }
    });
    await t.test("workspace managers cannot list, change or assign the other workspace's grant/owner", async () => {
      const listed = await (await call("/api/investor-access", adminA)).json();
      assert.deepEqual(listed.map((link: any) => link.id).sort(), linkIds.slice(0, 2).sort());
      assert.equal((await call(`/api/investor-access/${linkIds[2]}`, adminA, "PATCH", { action: "revoke" })).status, 404);
      assert.equal((await call("/api/investor-access", adminA, "POST", { entityId: entityIds[2], label: "Forbidden" })).status, 400);
      await assert.rejects(withTenantDbContext(userIds[0], tenantIds[1], async () => assert.fail("Cross-tenant callback executed")), /not an active member/);
    });
    await t.test("live-check runner passes safe probes, and administrator preview cannot masquerade as recipient", async () => {
      const run = (cookie: string) => runInvestorAccessChecks(((path: string, options: RequestInit) =>
        fetch(`${origin}${path}`, { ...options, headers: options.credentials === "omit" ? {} : { Cookie: cookie } })) as typeof fetch);
      const result = await run(investorA);
      assert.deepEqual(result.checks.filter(c => c.status === "fail"), []);
      assert.ok(result.checks.filter(c => c.status === "pass").length >= 12);
      assert.ok(result.checks.some(c => c.status === "not_tested"), "Manual steps must never be silently marked passed");
      const adminResult = await run(adminA);
      assert.equal(adminResult.checks[0].status, "fail");
      assert.equal(adminResult.checks[1].status, "not_tested");
    });
    await t.test("revocation invalidates existing recipient session without granting workspace access", async () => {
      assert.equal((await call(`/api/investor-access/${linkIds[0]}`, adminA, "PATCH", { action: "revoke" })).status, 200);
      assert.equal((await call("/api/investor-view", investorA)).status, 404);
      assert.equal((await call(`/api/investor-view/${linkIds[0]}`, investorA)).status, 404);
      assert.equal((await call("/api/dashboard", investorA)).status, 403);
      const [user] = await db.select().from(users).where(eq(users.id, userIds[2]));
      assert.equal(user.investorOnly, true);
      assert.equal((await call("/api/investor-view", investorB)).status, 200);
    });
    await t.test("logout invalidates the session and explicit ownership outranks parent ownership", async () => {
      assert.equal((await call("/api/logout", investorB, "POST")).status, 200);
      assert.equal((await call("/api/investor-view", investorB)).status, 401);
      assert.equal(investorOwnsRow({ entityId: entityIds[1] }, entityIds[0], entityIds[0]), false);
      assert.equal(investorOwnsRow({ entityId: null }, entityIds[0], entityIds[0]), true);
      assert.equal(investorOwnsRow({ entityId: null, entityName: `${tag}-owner-0` }, entityIds[0]), false);
    });
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    }
    await db.transaction(async tx => {
      await tx.delete(investorAccessLinks).where(inArray(investorAccessLinks.id, linkIds));
      await tx.delete(privateInvestments).where(inArray(privateInvestments.tenantId, tenantIds));
      await tx.delete(entities).where(inArray(entities.id, entityIds));
      await tx.delete(tenantMembers).where(inArray(tenantMembers.tenantId, tenantIds));
      await tx.delete(tenants).where(inArray(tenants.id, tenantIds));
      await tx.delete(users).where(inArray(users.id, userIds));
    });
    const remaining = await db.select({ id: users.id }).from(users).where(inArray(users.id, userIds));
    assert.deepEqual(remaining, [], "Synthetic test accounts must be cleaned up");
  }
});

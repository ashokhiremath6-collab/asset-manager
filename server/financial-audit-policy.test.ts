import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { auditRequestReceipt, correctionDelta, createAuditRecorder, shouldRecordAuditRequest } from "./financial-audit-policy";

test("automatic receipts cover writes without auditing reads or client-authored activity events", () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    assert.equal(shouldRecordAuditRequest(method, "/api/real-estate/abc/documents"), true);
    assert.equal(shouldRecordAuditRequest(method, "/api/trade-transactions/abc"), true);
  }
  assert.equal(shouldRecordAuditRequest("GET", "/api/portfolios"), false);
  assert.equal(shouldRecordAuditRequest("POST", "/api/login"), false);
  assert.equal(shouldRecordAuditRequest("POST", "/api/audit-events"), false);
  assert.equal(shouldRecordAuditRequest("POST", "/auth/google"), false);
});

test("receipt retains only method, route template, safe record ID and response status", () => {
  assert.deepEqual(auditRequestReceipt("POST", "/api/portfolios/:id", "abc-123", 200), {
    method: "POST", route: "/api/portfolios/:id", recordId: "abc-123", status: 200,
  });
  assert.equal(auditRequestReceipt("POST", "/api/files/:id", "https://private/file?token=x", 200).recordId, null);
});

test("before/after evidence contains only reviewed fields, including explicit zero and null", () => {
  assert.deepEqual(correctionDelta({ quantity: 12, name: "Old", untouched: 99 }, { quantity: 0, name: null }), [
    { field: "quantity", before: 12, after: 0 }, { field: "name", before: "Old", after: null },
  ]);
});

const settle = () => new Promise(resolve => setImmediate(resolve));
test("entries continue immediately, server identity wins, and workspace cannot change after save", async () => {
  const saved: unknown[][] = [];
  const record = createAuditRecorder({
    memberships: async () => [{ id: "office" }, { id: "other" }],
    save: async (...args) => { saved.push(args); },
    failed: () => assert.fail("Unexpected persistence failure"),
  });
  const req: any = {
    isAuthenticated: () => true, user: { id: "staff" }, method: "PATCH",
    originalUrl: "/api/portfolios/abc?token=private",
    session: { activeTenantId: "office" }, route: { path: "/api/portfolios/:id" },
    params: { id: "abc" }, body: { userId: "owner", tenantId: "other", password: "private" },
  };
  const res: any = Object.assign(new EventEmitter(), { statusCode: 200 });
  let continued = false;
  record(req, res, () => { continued = true; });
  assert.equal(continued, true);
  assert.equal(saved.length, 0);
  req.session.activeTenantId = "other";
  res.emit("finish");
  await settle();
  assert.deepEqual(saved[0], ["staff", "office", "portfolios", {
    method: "PATCH", route: "/api/portfolios/:id", recordId: "abc", status: 200,
  }]);
});

test("failed requests, unauthenticated writes and invalid workspaces cannot create success receipts", async () => {
  const saved: unknown[] = [];
  const record = createAuditRecorder({
    memberships: async () => [{ id: "office" }, { id: "other" }],
    save: async (...args) => { saved.push(args); },
    failed: () => assert.fail("Unexpected persistence failure"),
  });
  for (const [authenticated, status, tenant] of [[false, 200, "office"], [true, 409, "office"], [true, 200, "forged"]]) {
    const req: any = {
      isAuthenticated: () => authenticated, user: { id: "staff" }, method: "POST",
      originalUrl: "/api/portfolios", session: { activeTenantId: tenant },
      route: { path: "/api/portfolios" }, params: {},
    };
    const res: any = Object.assign(new EventEmitter(), { statusCode: status });
    record(req, res, () => {});
    res.emit("finish");
  }
  await settle();
  assert.equal(saved.length, 0);
});

test("receipt failure is reported without replaying or blocking a financial write", async () => {
  let failures = 0, saves = 0, continues = 0;
  const record = createAuditRecorder({
    memberships: async () => [{ id: "office" }],
    save: async () => { saves++; throw new Error("offline"); },
    failed: () => { failures++; },
  });
  const req: any = {
    isAuthenticated: () => true, user: { id: "staff" }, method: "POST",
    originalUrl: "/api/portfolios", session: {}, route: { path: "/api/portfolios" }, params: {},
  };
  const res: any = Object.assign(new EventEmitter(), { statusCode: 201 });
  record(req, res, () => { continues++; });
  res.emit("finish");
  await settle();
  assert.deepEqual([continues, saves, failures], [1, 1, 1]);
});

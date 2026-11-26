import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { planRecognitionReview, registerImportRecognitionReview } from "./import-recognition-review";

const catalog = [{ fundName: "Example Growth Fund", category: "Equity", isin: "INF000A01010", entityId: "owner", currency: "INR" }];
const source = { funds: [{ fundName: "Example Growth Fnd", category: "Shares", isin: "INF000A01010",
  entityId: "owner", currency: "INR", units: 12.34, currentValue: 9876.54 }] };

test("scheme and policy identifiers support renamed headings without relying on spelling similarity", () => {
  for (const field of ["schemeCode", "policyNumber", "ticker", "symbol"]) {
    const plan = planRecognitionReview({ funds: [{ fundName: "Entirely different document title",
      [field]: " id123 ", entityId: "owner", currency: "INR" }] }, [{
      fundName: "Existing recognised heading", [field]: "ID123", entityId: "owner", currency: "INR",
    }]);
    const issue = plan.issues.find(issue => issue.field === "fundName")!;
    assert.ok(issue, `Missing identifier-backed clarification for ${field}`);
    assert.equal(issue.choices[0].label, "Existing recognised heading");
    assert.match(issue.choices[0].detail!, /Matching identifiers/);
    assert.equal(plan.body.funds[0].fundName, "Entirely different document title");
  }
});

test("nested rows inherit selected owner and currency rather than suggesting another owner's position", () => {
  const plan = planRecognitionReview({ entityId: "owner", currency: "USD", holdings: [{
    fundName: "Different issuer heading", schemeCode: "CODE",
  }] }, [
    { fundName: "Correct existing fund", schemeCode: "CODE", entityId: "owner", currency: "USD" },
    { fundName: "Another owner's fund", schemeCode: "CODE", entityId: "other", currency: "USD" },
    { fundName: "Different currency fund", schemeCode: "CODE", entityId: "owner", currency: "INR" },
  ]);
  const issue = plan.issues.find(issue => issue.field === "fundName")!;
  assert.deepEqual(issue.choices.map(choice => choice.label), ["Correct existing fund"]);
});

test("names and classifications are explicit choices; economics and source body remain unchanged", () => {
  const original = structuredClone(source);
  const plan = planRecognitionReview(source, catalog);
  assert.deepEqual(source, original);
  assert.equal(plan.issues.length, 2);
  const selected = Object.fromEntries(plan.issues.map(issue => [issue.key, "choice-0"]));
  const reviewed = plan.apply(selected);
  assert.equal(reviewed.body.funds[0].fundName, catalog[0].fundName);
  assert.equal(reviewed.body.funds[0].category, "Equity");
  assert.equal(reviewed.body.funds[0].units, 12.34);
  assert.equal(reviewed.body.funds[0].currentValue, 9876.54);
  assert.equal(reviewed.evidence.length, 2);
  assert.throws(() => planRecognitionReview(source, catalog).apply({}), /every/);
  assert.throws(() => planRecognitionReview(source, catalog).apply(Object.fromEntries(plan.issues.map(issue => [issue.key, "foreign-choice"]))), /displayed/);
  const retained = planRecognitionReview(source, catalog);
  assert.deepEqual(retained.apply(Object.fromEntries(retained.issues.map(issue => [issue.key, "__keep"]))).body, source);
});

test("identifier conflicts do not suggest a different security name and signed/native targets remain unchanged", () => {
  const renamed = planRecognitionReview({ funds: [{ ...source.funds[0], fundName: "Completely New Legal Heading", category: "Equity" }] }, catalog);
  assert.equal(renamed.issues.length, 1);
  assert.equal(renamed.issues[0].field, "fundName");
  assert.equal(renamed.issues[0].choices[0].label, "Example Growth Fund");
  const differentId = { funds: [{ ...source.funds[0], isin: "INF999A01010" }] };
  const plan = planRecognitionReview(differentId, catalog);
  assert.equal(plan.issues.some(issue => issue.field === "fundName"), false);
  const sameName = planRecognitionReview({ funds: [{ ...source.funds[0], fundName: catalog[0].fundName, isin: "INF999A01010" }] }, catalog);
  assert.equal(sameName.issues.some(issue => issue.field === "isin"), true);
  for (const body of [
    { reconciliationSessionId: "signed", ...source },
    { statementReceipt: "signed", ...source },
    { rows: [{ ...source.funds[0], importAction: "update", targetFundId: "reviewed-native-fund" }] },
  ]) {
    const protectedPlan = planRecognitionReview(body, catalog);
    assert.equal(protectedPlan.issues.length, 0);
    assert.deepEqual(protectedPlan.body, body);
  }
});

test("unfamiliar fixed-income types are explicitly mapped, never silently guessed", () => {
  const plan = planRecognitionReview({ holdings: [{ instrumentName: "Example Bond", instrumentType: "Corporate debenture" }] }, [],
    "/api/fixed-income/import-confirm");
  assert.equal(plan.issues.length, 1);
  assert.equal(plan.issues[0].allowKeep, false);
  const selected = plan.issues[0].choices.find(choice => choice.label === "NCD")!;
  assert.equal(plan.apply({ [plan.issues[0].key]: selected.id }).body.holdings[0].instrumentType, "NCD");
  assert.throws(() => planRecognitionReview({ holdings: [{ instrumentType: "Unknown" }] }, [], "/api/fixed-income/import-confirm")
    .apply({ "holdings[0].instrumentType": "__keep" }), /displayed/);
});

test("unfamiliar categories are reviewable even without a saved label directory", () => {
  const body = { rows: [{ category: "New report heading", currentValue: 500 }] };
  const plan = planRecognitionReview(body, []);
  assert.equal(plan.issues.length, 1);
  assert.equal(plan.issues[0].allowKeep, true);
  assert.equal(plan.issues[0].choices.length, 0);
  assert.throws(() => plan.apply({}), /Review every/);
  assert.deepEqual(plan.apply({ [plan.issues[0].key]: "__keep" }).body, body);
  assert.equal(plan.apply({ [plan.issues[0].key]: "__keep" }).evidence[0].before, "New report heading");
  assert.equal(plan.apply({ [plan.issues[0].key]: "__keep" }).evidence[0].after, "New report heading");
});

test("ten native confirmation routes accept reviewed recognition before writing and reject stale, foreign or replayed decisions", async () => {
  const paths = ["/api/snapshots/confirm", "/api/snapshots/confirm-wealth-register", "/api/alternatives/confirm-wealth-register",
    "/api/pms/confirm-wealth-register", "/api/mutual-funds/bulk-confirm", "/api/private-investments/bulk-create",
    "/api/private-equity/bulk-create", "/api/debt-funds/import-confirm", "/api/fixed-income/import-confirm", "/api/real-estate/import"];
  const app = express();
  app.use(express.json());
  let writes = 0, audits = 0;
  let directory = structuredClone(catalog);
  const consumed = new Set<string>();
  registerImportRecognitionReview(app, {
    tenant: async req => req.headers["x-tenant"] as string || "tenant",
    role: async (req, res) => { if (req.headers["x-role"] === "viewer") { res.status(403).end(); return false; } return true; },
    user: req => req.headers["x-user"] as string || "editor",
    catalog: async () => directory,
    signingSecret: "synthetic-test-signing-key",
    record: async (_tenant, _user, nonce) => {
      if (consumed.has(nonce)) throw Object.assign(new Error("Already used."), { code: "IMPORT_RECOGNITION_CONSUMED" });
      consumed.add(nonce);
      audits++;
    },
  });
  for (const path of paths) app.post(path, (req, res) => { writes++; res.json(req.body); });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const send = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  try {
    for (const path of paths) {
      const before = writes;
      const response = await send(path, source);
      assert.equal(response.status, 409);
      const challenge = await response.json();
      assert.equal(challenge.code, "IMPORT_RECOGNITION_REVIEW_REQUIRED");
      assert.equal(writes, before);
      const approval = { ...source, _importRecognitionReview: { reviewId: challenge.reviewId,
        decisions: Object.fromEntries(challenge.issues.map((issue: any) => [issue.key, "choice-0"])) } };
      assert.equal((await send(path, approval, { "x-tenant": "foreign" })).status, 409);
      assert.equal((await send(path, approval, { "x-user": "foreign" })).status, 409);
      assert.equal((await send(path, { ...approval, changedAmount: 1 })).status, 409);
      const saved = await send(path, approval);
      assert.equal(saved.status, 200);
      assert.equal((await saved.json()).funds[0].fundName, "Example Growth Fund");
      assert.equal(writes, before + 1);
      assert.equal((await send(path, approval)).status, 409);
    }
    assert.equal(audits, paths.length);
    const challenge = await (await send(paths[0], source)).json();
    directory = [{ ...catalog[0], fundName: "Changed saved identity" }];
    assert.equal((await send(paths[0], { ...source, _importRecognitionReview: { reviewId: challenge.reviewId, decisions: {} } })).status, 409);
    assert.equal((await send(paths[0], source, { "x-role": "viewer" })).status, 403);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

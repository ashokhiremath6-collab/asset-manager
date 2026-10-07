import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { planIiflStatementUpdates, type IiflStatementUpdateRow } from "./iifl-statement-update";
import { iiflStatementReviewKey, suggestIiflStatementTarget, IIFL_BROKER_CASH_TARGET, isIiflBrokerCash } from "@shared/iifl-statement-update";

const original = () => ({
  id: "original", tenantId: "tenant", bucket: "IIFL", name: "Example fund Series 8 Class A2 (AIF CATEGORY II)-07-JUN-2027",
  entityName: "Example owner", source: "Wealth Register Report", quantity: 1, purchaseValue: 500,
  currentValue: 650, marketPrice: 650, purchaseDate: "2020-01-01", irrPct: 12, updatedAt: new Date("2026-09-01T10:20:30.123Z"),
});
const update = (holding = original()): IiflStatementUpdateRow => ({
  targetHoldingId: holding.id, name: "Example fund - Series 8 - Class A2",
  entityName: "Example owner", reviewKey: iiflStatementReviewKey(holding),
  currentValue: 580, asOfDate: "2026-09-30",
});

test("value-only update retains the original investment and original aggregate unit basis", () => {
  const before = original();
  const [plan] = planIiflStatementUpdates("tenant", [update()], [before], "2026-10-06");
  assert.equal(plan.before.id, "original");
  assert.equal(plan.changes.currentValue, 580);
  assert.equal(plan.changes.marketPrice, 580);
  for (const field of ["purchaseValue", "quantity", "purchaseDate", "entityName", "name", "irrPct"]) {
    assert.equal(field in plan.changes, false);
  }
  assert.equal(before.currentValue, 650);
  assert.equal(plan.changes.rawRowJson.asOfDate, "2026-09-30");
});

test("true per-unit holdings keep a consistent total and price", () => {
  const holding = { ...original(), quantity: 10 };
  const [plan] = planIiflStatementUpdates("tenant", [update(holding)], [holding], "2026-10-06");
  assert.equal(plan.changes.marketPrice, 58);
});

test("explicit duplicate selection retains the duplicate record for audited archival", () => {
  const duplicate = { ...original(), id: "duplicate", name: update().name, source: "IIFL Statement", currentValue: 580 };
  const row = { ...update(), duplicates: [{ holdingId: "duplicate", reviewKey: iiflStatementReviewKey(duplicate) }] };
  const [plan] = planIiflStatementUpdates("tenant", [row], [original(), duplicate], "2026-10-06");
  assert.deepEqual(plan.retired, [duplicate]);
  assert.equal(plan.before.purchaseValue, 500);
  assert.equal(duplicate.currentValue, 580);
});

test("same fund under another owner or tenant, and Promoter positions, cannot be updated or archived", () => {
  for (const changed of [{ tenantId: "other" }, { entityName: "Other owner" }, { bucket: "PROMOTER" }]) {
    const holding = { ...original(), ...changed };
    assert.throws(() => planIiflStatementUpdates("tenant", [update()], [holding], "2026-10-06"), /workspace's IIFL book/);
  }
});

test("unmatched, repeated or stale destinations fail the entire plan", () => {
  assert.throws(() => planIiflStatementUpdates("tenant", [{ ...update(), targetHoldingId: "" }], [original()], "2026-10-06"));
  assert.throws(() => planIiflStatementUpdates("tenant", [update(), update()], [original()], "2026-10-06"), /only once/);
  const changed = { ...original(), updatedAt: new Date("2026-10-01") };
  assert.throws(() => planIiflStatementUpdates("tenant", [update()], [changed], "2026-10-06"), /changed during review/);
});

test("non-statement rows and different investments or values cannot be retired as duplicates", () => {
  for (const changed of [{ source: "MANUAL" }, { name: "Different fund" }, { currentValue: 500 }]) {
    const duplicate = { ...original(), id: "duplicate", source: "IIFL Statement", name: update().name, currentValue: 580, ...changed };
    const row = { ...update(), duplicates: [{ holdingId: duplicate.id, reviewKey: iiflStatementReviewKey(duplicate) }] };
    assert.throws(() => planIiflStatementUpdates("tenant", [row], [original(), duplicate], "2026-10-06"), /reviewed copies/);
  }
});

test("older marks, impossible dates, negative/invalid money and reopened zero-unit positions are rejected", () => {
  for (const changed of [
    { currentValue: -1 }, { currentValue: NaN }, { currentValue: 1e13 }, { currentValue: 1.001 },
    { asOfDate: "2026-02-31" }, { asOfDate: "2027-01-01" }, { asOfDate: null },
  ]) {
    assert.throws(() => planIiflStatementUpdates("tenant", [{ ...update(), ...changed } as any], [original()], "2026-10-06"));
  }
  const holding = { ...original(), rawRowJson: { asOfDate: "2026-10-01" } };
  assert.throws(() => planIiflStatementUpdates("tenant", [update(holding)], [holding], "2026-10-06"), /older statement/);
  const zero = { ...original(), quantity: 0 };
  assert.throws(() => planIiflStatementUpdates("tenant", [update(zero)], [zero], "2026-10-06"), /zero-unit/);
});

test("review keys agree between database Date values and JSON browser responses", () => {
  const row = original();
  assert.equal(iiflStatementReviewKey(row), iiflStatementReviewKey(JSON.parse(JSON.stringify(row))));
});

test("format variants suggest only the exact owner/class/series original, never the uploaded duplicate", () => {
  const row = original();
  const duplicate = { ...row, id: "duplicate", name: update().name, source: "IIFL Statement" };
  const other = { ...row, id: "other", entityName: "Other owner" };
  assert.equal(suggestIiflStatementTarget([row, duplicate, other], update().name, row.entityName), row.id);
  assert.equal(suggestIiflStatementTarget([other], update().name, row.entityName), "");
  assert.equal(suggestIiflStatementTarget([row], "Example fund Series 9 Class A2", row.entityName), "");
  assert.equal(suggestIiflStatementTarget([row, { ...row, id: "second original" }], update().name, row.entityName), "");
});

test("broker cash offers its own destination, never an investment or another owner's cash", () => {
  const cash = { ...original(), id: "cash", name: "Broker cash", quantity: 0 };
  assert.equal(isIiflBrokerCash(" Broker  cash "), true);
  assert.equal(isIiflBrokerCash("Bank balance [1234]"), false);
  assert.equal(suggestIiflStatementTarget([original()], "Broker cash", "Example owner"), IIFL_BROKER_CASH_TARGET);
  assert.equal(suggestIiflStatementTarget([cash], "Broker cash", "Example owner"), "cash");
  assert.equal(suggestIiflStatementTarget([cash], "Broker cash", "Other owner"), IIFL_BROKER_CASH_TARGET);
  assert.equal(suggestIiflStatementTarget([cash, { ...cash, id: "second" }], "Broker cash", "Example owner"), "");
  const row = { ...update(), targetHoldingId: cash.id, reviewKey: iiflStatementReviewKey(cash),
    name: "Broker cash", currentValue: -6195 };
  const [plan] = planIiflStatementUpdates("tenant", [row], [cash], "2026-10-07");
  assert.equal(plan.changes.currentValue, -6195);
  assert.equal(plan.changes.marketPrice, cash.marketPrice);
  assert.equal("purchaseValue" in plan.changes, false);
  assert.throws(() => planIiflStatementUpdates("tenant", [{ ...update(), name: "Broker cash", currentValue: -6195 }],
    [original()], "2026-10-07"), /never an investment/);
  assert.throws(() => planIiflStatementUpdates("tenant", [row, { ...row, targetHoldingId: "second" }],
    [cash, { ...cash, id: "second" }], "2026-10-07"), /one broker cash balance/);
});

test("statement save is transactional, creates no investment or flow, and current storage excludes only reviewed IIFL archives", async () => {
  const routes = await readFile("server/routes.ts", "utf8");
  const route = routes.slice(routes.indexOf('app.post("/api/iifl-investments/statement",'), routes.indexOf("// ─── Fixed Income Holdings"));
  assert.match(route, /withTenantDbContext/);
  assert.match(route, /confirmValueUpdate/);
  assert.match(route, /resolveIiflStatementOwnership/);
  assert.doesNotMatch(route, /createEquityLineHolding/);
  const service = await readFile("server/iifl-statement-update.ts", "utf8");
  assert.doesNotMatch(service, /insert\(manualAssetCashFlows\)|delete\(/);
  assert.match(service, /hasBoundHistory/);
  assert.match(service, /iiflStatementSupersededBy/);
  const storage = await readFile("server/storage.ts", "utf8");
  assert.match(storage, /bucket === "IIFL" \? sql`.*iiflStatementSupersededBy/);
});

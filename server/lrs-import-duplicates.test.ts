import test from "node:test";
import assert from "node:assert/strict";
import { createLrsDuplicateFilter, planLrsImportTransactions, LrsImportDuplicateConflict } from "./lrs-import-duplicates";
const context = { tenantId: "tenant", entityId: "owner", accountId: "S-123", securityCode: "ABC UW" };
const row = { action: "BUY", legKind: "SECURITY", currency: "USD", quantity: 10, price: 12.34,
  signedCashAmount: -123.4, tradeDate: "2026-08-01", valueDate: "2026-08-03",
  sourceReference: "reference", sourceFileHash: "old" };
test("overlapping statements ignore file, layout and row order but preserve financial identity", () => {
  const duplicate = createLrsDuplicateFilter([{ row, context }]);
  assert.equal(duplicate({ ...row, sourceFileHash: "new", price: Math.fround(12.34) }, context), true);
  assert.equal(duplicate(row, context), false);
});
test("two identical fills remain two; overlapping saved files do not inflate the count", () => {
  const duplicate = createLrsDuplicateFilter([
    { row, context }, { row, context }, { row: { ...row, sourceFileHash: "another" }, context },
  ]);
  assert.equal(duplicate(row, context), true);
  assert.equal(duplicate(row, context), true);
  assert.equal(duplicate(row, context), false);
});
test("owner, tenant, account, currency, reference, amount and year differences are not merged", () => {
  for (const patch of [{ currency: "SGD" }, { sourceReference: "different" },
    { tradeDate: "2025-08-01" }])
    assert.equal(createLrsDuplicateFilter([{ row, context }])({ ...row, ...patch }, context), false);
  for (const patch of [{ tenantId: "other" }, { entityId: "other" }, { accountId: "other" }])
    assert.equal(createLrsDuplicateFilter([{ row, context }])(row, { ...context, ...patch }), false);
});
test("exact confirmed manual cash and units match without an imported reference", () => {
  const manual = { ...row, sourceReference: null, sourceFileHash: null, valueDate: null };
  const before = JSON.stringify(manual);
  assert.equal(createLrsDuplicateFilter([{ row: manual, context, manual: true }])(row, context), true);
  assert.equal(JSON.stringify(manual), before);
});
test("pending evidence cannot prevent a later settled transaction from being recorded", () => {
  assert.equal(createLrsDuplicateFilter([{ row: { ...row, settlementStatus: "PENDING" }, context }])(row, context), false);
});
const security = { ...row, reference: "reference", linkedEventId: "event" };
const cash = { ...security, legKind: "CASH", quantity: 0, price: null };
test("a complete repeated security/cash pair is excluded together, independent of row order", () => {
  const filter = createLrsDuplicateFilter([{ row: security, context }, { row: cash, context }]);
  const plan = planLrsImportTransactions([cash, security], () => context, filter);
  assert.equal(plan.rows.length, 0);
  assert.equal(plan.duplicateCount, 2);
});
test("a partial match stops before either leg is applied", () => {
  const filter = createLrsDuplicateFilter([{ row: security, context }]);
  assert.throws(() => planLrsImportTransactions([security, cash], () => context, filter), LrsImportDuplicateConflict);
});
test("a confirmed manual purchase excludes its exact statement share and cash evidence together", () => {
  const filter = createLrsDuplicateFilter([{ row: { ...row, sourceReference: null, sourceFileHash: null },
    context, manual: true }]);
  const plan = planLrsImportTransactions([{ ...security, signedCashAmount: null }, cash], () => context, filter);
  assert.equal(plan.rows.length, 0);
});
test("a new paired transaction is retained without altering its financial evidence", () => {
  const rows = [security, cash];
  const before = JSON.stringify(rows);
  assert.deepEqual(planLrsImportTransactions(rows, () => context, createLrsDuplicateFilter([])).rows, rows);
  assert.equal(JSON.stringify(rows), before);
});
test("changed economics under a known reference require review, rather than duplicating history", () => {
  assert.throws(() => createLrsDuplicateFilter([{ row, context }])({ ...row, quantity: 11 }, context),
    LrsImportDuplicateConflict);
  assert.throws(() => createLrsDuplicateFilter([{ row, context }])({ ...row, signedCashAmount: -124 }, context),
    LrsImportDuplicateConflict);
});

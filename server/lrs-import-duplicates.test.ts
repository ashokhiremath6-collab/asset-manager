import test from "node:test";
import assert from "node:assert/strict";
import { createLrsDuplicateFilter } from "./lrs-import-duplicates";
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
    { signedCashAmount: -124 }, { tradeDate: "2025-08-01" }])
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

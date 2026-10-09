import assert from "node:assert/strict";
import { test } from "node:test";
import { selectReviewedLrsCalculationRows, isReviewedLrsPosition, uniqueReviewedLrsLineages } from "./lrs-reviewed-calculation";

const base = { tenantId: "tenant", entityId: "owner", portfolioId: "portfolio", appliedHoldingId: "holding",
  currency: "USD", action: "BUY", quantity: 10, price: 100, amount: 1000, tradeDate: "2026-05-26" };
const imported = { ...base, id: "statement", legKind: "SECURITY", linkedEventId: "event", signedCashAmount: -1002 };

test("scoped purchase uses statement evidence once and preserves the input", () => {
  const legacy = { ...base, id: "legacy", tradeDate: "2026-05-27" };
  const settlement = { ...imported, id: "cash", legKind: "CASH", quantity: 0, valueDate: "2026-05-27" };
  const rows = [legacy, imported, settlement];
  const before = structuredClone(rows);
  assert.deepEqual(selectReviewedLrsCalculationRows(rows).map(r => r.id), ["statement", "cash"]);
  assert.deepEqual(rows, before);
});
test("does not collapse another owner, currency, or date", () => {
  for (const difference of [{ entityId: "other" }, { currency: "SGD" }, { tradeDate: "2026-05-20" }]) {
    assert.equal(selectReviewedLrsCalculationRows([{ ...base, ...difference }, imported]).length, 2);
  }
});
test("ambiguous same-sized purchases remain available for validation", () => {
  assert.equal(selectReviewedLrsCalculationRows([base, imported, { ...imported, linkedEventId: "another" }]).length, 3);
});
test("saved native dividend credit is recognised without mutating source fields", () => {
  const dividend = { ...base, action: "DIVIDEND", quantity: 0, price: 0, amount: null,
    legKind: "CASH", linkedEventId: "dividend", nativeCredit: 1.84 };
  assert.equal(selectReviewedLrsCalculationRows([dividend])[0].signedCashAmount, 1.84);
  assert.equal("signedCashAmount" in dividend, false);
});
test("repeated evidence and a matching legacy dividend are counted once", () => {
  const legacy = { ...base, action: "DIVIDEND", quantity: 0, amount: 1.84 };
  const dividend = { ...legacy, legKind: "CASH", linkedEventId: "dividend", nativeCredit: 1.84, amount: null };
  assert.equal(selectReviewedLrsCalculationRows([legacy, dividend, { ...dividend }]).length, 1);
});
test("unreviewed holdings do not acquire approval", () => {
  assert.equal(isReviewedLrsPosition("unreviewed"), false);
  assert.equal(isReviewedLrsPosition("42c0e25a-0898-4645-946b-7d14cd2cd5ee"), true);
});
test("corrected trades win over rounded statement prices and retire their cash companion", () => {
  const corrected = { ...base, id: "corrected", price: 99.85, correctionOfTransactionId: "prior" };
  const settlement = { ...imported, id: "cash", legKind: "CASH", quantity: 0 };
  assert.deepEqual(selectReviewedLrsCalculationRows([corrected, imported, settlement]).map(r => r.id), ["corrected"]);
});
test("cashless split evidence is counted once", () => {
  const split = { ...base, action: "SPLIT", price: null, amount: null };
  assert.equal(selectReviewedLrsCalculationRows([split,
    { ...split, legKind: "SECURITY", linkedEventId: "split" }]).length, 1);
});
test("a different purchase year cannot be silently treated as a duplicate", () => {
  assert.equal(selectReviewedLrsCalculationRows([{ ...base, tradeDate: "2025-05-26" }, imported]).length, 2);
});
test("combined XIRR counts an exact reviewed statement lineage once; other positions remain", () => {
  const rows = [{ holdingId: "older" }, { holdingId: "head" }, { holdingId: "other" }];
  assert.deepEqual(uniqueReviewedLrsLineages(rows, new Map([["older", "head"], ["head", "head"]])),
    [{ holdingId: "head" }, { holdingId: "other" }]);
  assert.equal(rows.length, 3);
});
test("overlapping statements repeat a receipt, not its cash flow; same-file multiplicity survives", () => {
  const receipt = { ...base, action: "DIVIDEND", quantity: 0, legKind: "CASH",
    signedCashAmount: 1.84, sourceFileHash: "old", linkedEventId: "old-event" };
  const newer = { ...receipt, sourceFileHash: "new", linkedEventId: "new-event" };
  assert.equal(selectReviewedLrsCalculationRows([receipt, newer]).length, 1);
  assert.equal(selectReviewedLrsCalculationRows([receipt,
    { ...receipt, linkedEventId: "another-real-receipt" }, newer]).length, 2);
});

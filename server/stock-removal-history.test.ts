import { test } from "node:test";
import assert from "node:assert/strict";
import type { TradeTransaction } from "@shared/schema";
import { resolveStockRemovalHistory } from "./stock-removal-history";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";

const trade = (id: string, fields: Partial<TradeTransaction> = {}) => ({
  id, name: "Sealmatic", entityId: null, appliedHoldingId: null,
  action: "BUY", quantity: 1800, currency: "INR", ...fields,
} as TradeTransaction);
const resolve = (rows: TradeTransaction[]) =>
  resolveStockRemovalHistory(rows, "selected", null, "unassigned:name:sealmatic");

test("fully reversed history linked to another position is retained without blocking removal", () => {
  const rows = [
    trade("original"),
    trade("undo", { reversalOfTransactionId: "original", appliedHoldingId: "old-position", action: "SELL" }),
    trade("other-owner", { entityId: "other-owner", appliedHoldingId: "old-position" }),
    trade("selected-buy", { appliedHoldingId: "selected" }),
  ];
  const result = resolve(rows);
  assert.deepEqual(result.archived.map(t => t.id), ["selected-buy"]);
  assert.deepEqual(new Set(result.retainedRetiredIds), new Set(["original", "undo"]));
  assert.deepEqual(selectCurrentLedgerVersions(rows.filter(t => !result.archived.includes(t))).map(t => t.id), ["other-owner"]);
});

test("same-owner corrective ancestry in an old snapshot can be archived as a whole", () => {
  const result = resolve([
    trade("old", { appliedHoldingId: "older-snapshot" }),
    trade("undo", { appliedHoldingId: "older-snapshot", reversalOfTransactionId: "old" }),
    trade("replacement", { appliedHoldingId: "selected", correctionOfTransactionId: "old" }),
  ]);
  assert.deepEqual(new Set(result.archived.map(t => t.id)), new Set(["old", "undo", "replacement"]));
});

test("active different-owner history still blocks and is never archived", () => {
  assert.throws(() => resolve([trade("foreign", { appliedHoldingId: "selected", entityId: "other" })]), /another position or owner/);
});

test("active corrective descendant in another position still blocks", () => {
  assert.throws(() => resolve([
    trade("selected", { appliedHoldingId: "selected" }),
    trade("replacement", { appliedHoldingId: "other-position", correctionOfTransactionId: "selected" }),
  ]), /another position or owner/);
});

test("missing ancestors and fund switches fail closed", () => {
  assert.throws(() => resolve([trade("selected", { appliedHoldingId: "selected", reversalOfTransactionId: "missing" })]), /missing/);
  assert.throws(() => resolve([trade("switch", { appliedHoldingId: "selected", switchPairId: "pair" })]), /switch/);
});

test("both correction and reversal edges are inspected", () => {
  assert.throws(() => resolve([
    trade("selected", { appliedHoldingId: "selected", reversalOfTransactionId: "old", correctionOfTransactionId: "missing" }),
    trade("old"),
  ]), /missing/);
});

test("different-security ancestors cannot be archived with a current holding", () => {
  assert.throws(() => resolve([
    trade("old", { appliedHoldingId: "older", name: "Other security" }),
    trade("replacement", { appliedHoldingId: "selected", correctionOfTransactionId: "old" }),
  ]), /another position or owner/);
});
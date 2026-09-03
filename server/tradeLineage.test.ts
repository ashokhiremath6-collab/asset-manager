import assert from "node:assert/strict";
import test from "node:test";
import { activeTradeRows, resolveEditableTrade } from "../client/src/lib/trade-lineage";

test("an old audit row resolves to its latest editable replacement", () => {
  const rows = [
    { id: "original" },
    { id: "undo-original", reversalOfTransactionId: "original" },
    { id: "replacement", correctionOfTransactionId: "original" },
    { id: "undo-replacement", reversalOfTransactionId: "replacement" },
    { id: "latest", correctionOfTransactionId: "replacement" },
  ];
  assert.equal(resolveEditableTrade(rows[0], rows)?.id, "latest");
  assert.equal(resolveEditableTrade(rows[1], rows)?.id, "latest");
  assert.deepEqual(activeTradeRows(rows).map(row => row.id), ["latest"]);
});

test("a transaction with a pure reversal has no editable active version", () => {
  const rows = [
    { id: "original" },
    { id: "reversal", reversalOfTransactionId: "original" },
  ];
  assert.equal(resolveEditableTrade(rows[0], rows), null);
  assert.equal(resolveEditableTrade(rows[1], rows), null);
  assert.deepEqual(activeTradeRows(rows), []);
});
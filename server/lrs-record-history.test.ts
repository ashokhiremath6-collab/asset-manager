import assert from "node:assert/strict";
import { test } from "node:test";
import { deriveLrsHistoryAmount, lrsHistoryInputSchema } from "./lrs-record-history";

test("LRS record-only history validates monetary inputs", () => {
  const valid = lrsHistoryInputSchema.safeParse({
    action: "BUY", tradeDate: "2025-01-31", quantity: 2, price: 10,
    fees: 1, currency: "USD", notes: null,
  });
  assert.equal(valid.success, true);
  assert.equal(deriveLrsHistoryAmount({ action: "BUY", quantity: 2, price: 10, fees: 1 }), 21);
  assert.equal(deriveLrsHistoryAmount({ action: "SELL", quantity: 2, price: 10, fees: 1 }), 19);

  for (const input of [
    { action: "BUY", tradeDate: "2025-02-30", quantity: 1, price: 1, fees: 0, currency: "USD" },
    { action: "BUY", tradeDate: "2025-01-01", quantity: 0, price: 1, fees: 0, currency: "USD" },
    { action: "BUY", tradeDate: "2025-01-01", quantity: 1, price: -1, fees: 0, currency: "USD" },
    { action: "SELL", tradeDate: "2025-01-01", quantity: 1, price: 2, fees: 3, currency: "USD" },
  ]) {
    assert.equal(lrsHistoryInputSchema.safeParse(input).success, false);
  }
});
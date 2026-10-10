import test from "node:test";
import assert from "node:assert/strict";
import { astecIrbReview as scope, reviewedClosedAstecIrbHolding as project } from "./reviewed-closed-sg-history";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";

test("All four approved Astec IRB snapshot copies retain zero current ownership without changing source evidence", () => {
  for (const id of scope.holdingIds) {
    const row = { id, entityId: scope.entityId, isin: scope.isin, currency: scope.currency,
      quantity: 165000, currentValue: 10000000, purchaseValue: 9992482.6, avgCost: 60.56,
      purchaseDate: "2026-05-25", rawRowJson: { originalStatement: true } };
    const result = project(row);
    assert.equal(result.quantity, 0);
    assert.equal(result.currentValue, 0);
    assert.equal(result.purchaseValue, 0);
    assert.equal(isRemovedStockHolding(result), true);
    assert.equal(result.purchaseDate, row.purchaseDate);
    assert.equal(result.rawRowJson.originalStatement, true);
    assert.equal(row.quantity, 165000);
    assert.deepEqual(project(result), result);
  }
});
test("Other IRB owners, replacement IDs, tenants, books and securities are not closed", () => {
  const row = { id: scope.holdingIds[0], entityId: scope.entityId, isin: scope.isin, currency: scope.currency, quantity: 165000 };
  for (const fields of [{ id: "new-position" }, { entityId: "other-owner" },
    { tenantId: "other-tenant" }, { portfolioId: "other-book" }, { isin: "other-security" }, { currency: "USD" }]) {
    const other = { ...row, ...fields };
    assert.deepEqual(project(other), other);
  }
});

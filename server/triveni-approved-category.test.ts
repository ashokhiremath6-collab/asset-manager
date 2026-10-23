import test from "node:test";
import assert from "node:assert/strict";
import { demergerStockAssignments } from "./demerger-stock-category";
import { reviewedFifoDemerger as scope } from "./reviewed-demerger-cost-basis";

test("approved allotted lots and separate purchase appear in Stocks India 2 without financial mutations", () => {
  const lots = [
    ["d4266bed-cc7d-45c1-9cee-951dcc1891a9", "385d6231-c13c-476c-85b1-5e5035137e62", 20100],
    ["ffc12711-43ce-430a-8c64-cb83511d014c", "428bb4b2-6b7a-452f-96a8-8c97e8408888", 8300],
    ["ccfa2203-d976-4960-a80c-e831672cc9d7", "41a585fc-2489-4fd7-afce-f64342954ad2", 7533],
    ["d71247ce-6a53-4a38-b51a-f318b3ef1a16", "41a585fc-2489-4fd7-afce-f64342954ad2", 11000],
  ] as const;
  for (const [id, entityId, quantity] of lots) {
    const h = { id, entityId, quantity, portfolioId: scope.portfolioId,
      isin: "INE2WKE01011", currency: "INR" };
    const assignments = [{ securityId: "parent", normalizedIsin: null, normalizedTicker: null,
      categoryId: "two", categoryName: "Stocks India 2", ownerKey: `id:${entityId}`,
      allocatedQuantity: quantity === 20100 ? 60300 : quantity === 8300 ? 24900 : 12600 }];
    const before = JSON.stringify({ h, assignments });
    assert.equal(demergerStockAssignments(scope.tenantId, h, [h], [], assignments)[0]?.allocatedQuantity, quantity);
    assert.equal(JSON.stringify({ h, assignments }), before);
    assert.deepEqual(demergerStockAssignments("other-tenant", h, [h], [], assignments), []);
    assert.deepEqual(demergerStockAssignments(scope.tenantId, { ...h, entityId: "other" }, [h], [], assignments), []);
    const explicit = { ...assignments[0], securityId: null, normalizedIsin: h.isin,
      categoryId: "three", categoryName: "Stocks India 3", allocatedQuantity: quantity };
    assert.deepEqual(demergerStockAssignments(scope.tenantId, h, [h], [], [...assignments, explicit]), [explicit]);
  }
});

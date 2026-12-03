import test from "node:test";
import assert from "node:assert/strict";
import { demergerStockAssignments } from "./demerger-stock-category";
import { reviewedFifoDemerger as scope } from "./reviewed-demerger-cost-basis";
import { projectSharedStockAllocations } from "./stock-categories";

test("reviewed Cellular correction puts both current Triveni positions in Stocks India 2 once", () => {
  const owner = "41a585fc-2489-4fd7-afce-f64342954ad2";
  const holdings = [11000, 7743].map((quantity, index) => ({
    id: `current-${index}`, entityId: owner, quantity, portfolioId: scope.portfolioId,
    isin: "INE2WKE01011", currency: "INR", purchaseValue: index ? 2980537.57 : 5888970.53,
  }));
  const parent = { securityId: null, normalizedIsin: "INE256C01024", normalizedTicker: null,
    categoryId: "two", categoryName: "Stocks India 2", ownerKey: `id:${owner}`, allocatedQuantity: 12600 };
  const stale = { ...parent, normalizedIsin: "INE2WKE01011",
    categoryId: "algorithm", categoryName: "Algorithm", allocatedQuantity: 7743 };
  const assignments = [parent, stale];
  const before = JSON.stringify({ holdings, assignments });
  const projected = holdings.map(h => projectSharedStockAllocations(h, holdings,
    demergerStockAssignments(scope.tenantId, h, holdings, [], assignments)));
  assert.deepEqual(projected.map(rows => rows[0]?.categoryId), ["two", "two"]);
  assert.deepEqual(projected.map((rows, index) =>
    rows[0]?.allocatedQuantity ?? holdings[index].quantity), [11000, 7743]);
  assert.equal(JSON.stringify({ holdings, assignments }), before);
  assert.equal(demergerStockAssignments("other-tenant", holdings[0], holdings, [], assignments)[0]?.categoryId, "algorithm");
  assert.deepEqual(demergerStockAssignments(scope.tenantId,
    { ...holdings[0], entityId: "other-owner" }, holdings, [], assignments), []);
  assert.deepEqual(demergerStockAssignments(scope.tenantId,
    { ...holdings[0], isin: "OTHER" }, holdings, [], assignments), []);
  assert.equal(demergerStockAssignments(scope.tenantId,
    { ...holdings[0], portfolioId: "other-book" }, holdings, [], assignments)[0]?.categoryId, "algorithm");
  const future = { ...stale, categoryId: "three", categoryName: "Stocks India 3", allocatedQuantity: null };
  assert.deepEqual(demergerStockAssignments(scope.tenantId, holdings[0], holdings, [], [parent, future]), [future]);
});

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

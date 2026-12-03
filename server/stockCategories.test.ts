import assert from "node:assert/strict";
import test from "node:test";
import {
  assignmentIdentity,
  findStockAssignment,
  findStockAssignments,
  normalizeCategoryName,
  stockCategoryOwnerKey,
  stockAllocationScope,
  validateSharedStockAllocation,
  projectSharedStockAllocations,
  validateStockCategoryAllocations,
} from "./stock-categories";

test("multiple positions share one allocation budget without duplicating shares", () => {
  const first = { id: "purchase", entityId: "owner", isin: "INE123", quantity: 11000, currency: "INR" };
  const second = { ...first, id: "demerger", quantity: 7743 };
  const rows = [first, second, { ...first, entityId: "another" },
    { ...first, isin: "OTHER" }, { ...first, currency: "USD" }];
  const original = structuredClone(rows);
  const scope = stockAllocationScope(first, rows);
  assert.deepEqual(scope, { positionCount: 2, quantity: 18743 });
  assert.match(validateSharedStockAllocation(scope, [{ categoryId: "stocks-2", quantity: 7743 }])!, /all shares/);
  assert.match(validateSharedStockAllocation(scope, [
    { categoryId: "stocks-2", quantity: 7743 }, { categoryId: "algorithm", quantity: 11000 },
  ])!, /all shares/);
  const assignment = { securityId: null, normalizedIsin: "INE123", normalizedTicker: null,
    categoryId: "stocks-2", ownerKey: "id:owner", allocatedQuantity: 18743 };
  assert.equal(validateSharedStockAllocation(scope, [{ categoryId: "stocks-2", quantity: 18743 }]), null);
  const projected = [first, second].flatMap(row => projectSharedStockAllocations(row, rows, [assignment]));
  assert.deepEqual(projected.map(row => row.allocatedQuantity), [11000, 7743]);
  assert.equal(projected.reduce((sum, row) => sum + row.allocatedQuantity!, 0), 18743);
  assert.deepEqual(projectSharedStockAllocations(first, rows, [{ ...assignment, allocatedQuantity: 7743 }]), []);
  assert.deepEqual(rows, original, "allocation projection cannot mutate financial positions");
  assert.equal(assignment.allocatedQuantity, 18743);
});

test("whole-security assignments retain each position's full quantity", () => {
  const rows = [
    { id: "a", entityId: "owner", isin: "INE123", quantity: 50 },
    { id: "b", entityId: "owner", isin: "INE123", quantity: 20 },
  ];
  const assignment = { securityId: null, normalizedIsin: "INE123", normalizedTicker: null,
    categoryId: "stocks-2", ownerKey: "id:owner", allocatedQuantity: null };
  assert.deepEqual(projectSharedStockAllocations(rows[0], rows, [assignment]), [assignment]);
  assert.equal(validateSharedStockAllocation(stockAllocationScope(rows[0], rows), []), null);
});

test("category names normalize whitespace and case for portfolio uniqueness", () => {
  assert.equal(normalizeCategoryName("  Long   Term  "), "long term");
});

test("assignment resolution prefers securityId over exact fallback identifiers", () => {
  const assignments = [
    { securityId: "security-1", normalizedIsin: null, normalizedTicker: null, categoryId: "security-category" },
    { securityId: null, normalizedIsin: "INE123A", normalizedTicker: null, categoryId: "isin-category" },
    { securityId: null, normalizedIsin: null, normalizedTicker: "ABC", categoryId: "ticker-category" },
  ];
  assert.equal(findStockAssignment({
    securityId: "security-1", isin: "INE123A", ticker: "ABC",
  }, assignments)?.categoryId, "security-category");
  assert.equal(findStockAssignment({ isin: " ine123a " }, assignments)?.categoryId, "isin-category");
  assert.equal(findStockAssignment({ ticker: "abc" }, assignments)?.categoryId, "ticker-category");
});

test("assignment resolution never falls back to company names or partial tickers", () => {
  const assignments = [
    { securityId: null, normalizedIsin: null, normalizedTicker: "RELIANCE", categoryId: "one" },
  ];
  assert.equal(findStockAssignment({ ticker: "RELI" }, assignments), null);
  assert.deepEqual(assignmentIdentity({ securityId: "s", isin: " inE1 ", ticker: "abc" }), {
    securityId: "s", normalizedIsin: "INE1", normalizedTicker: "ABC",
  });
});

test("DBS statement evidence ISIN provides stable identity when the holding column is empty", () => {
  const assignments = [{
    securityId: null,
    normalizedIsin: "US30303M1027",
    normalizedTicker: null,
    categoryId: "growth",
  }];
  assert.equal(findStockAssignment({
    rawRowJson: {
      sourceKind: "dbs-investment-statement",
      statementClassification: "Equity",
      ISIN: "us30303m1027",
    },
  }, assignments)?.categoryId, "growth");
});

test("owner-specific quantity allocations override a legacy whole-security assignment", () => {
  const assignments = [
    { securityId: "airtel", normalizedIsin: null, normalizedTicker: null, categoryId: "legacy", ownerKey: null, allocatedQuantity: null },
    { securityId: "airtel", normalizedIsin: null, normalizedTicker: null, categoryId: "algorithm", ownerKey: "id:ashok", allocatedQuantity: 60 },
    { securityId: "airtel", normalizedIsin: null, normalizedTicker: null, categoryId: "other", ownerKey: "id:ashok", allocatedQuantity: 40 },
  ];
  assert.deepEqual(
    findStockAssignments({ securityId: "airtel", entityId: "ashok" }, assignments).map((row) => row.categoryId),
    ["algorithm", "other"],
  );
  assert.equal(findStockAssignment({ securityId: "airtel", entityId: "chitra" }, assignments)?.categoryId, "legacy");
  assert.equal(stockCategoryOwnerKey({ entityId: "ashok", entityName: "ignored" }), "id:ashok");
});

test("quantity allocations cannot duplicate a strategy or exceed shares owned", () => {
  assert.equal(validateStockCategoryAllocations(100, [
    { categoryId: "algorithm", quantity: 60 },
    { categoryId: "other", quantity: 40 },
  ]), null);
  assert.match(validateStockCategoryAllocations(100, [
    { categoryId: "algorithm", quantity: 60 },
    { categoryId: "other", quantity: 41 },
  ]) || "", /exceeds owned quantity/);
  assert.match(validateStockCategoryAllocations(100, [
    { categoryId: "algorithm", quantity: 60 },
    { categoryId: "algorithm", quantity: 40 },
  ]) || "", /only once/);
});
import assert from "node:assert/strict";
import test from "node:test";
import {
  assignmentIdentity,
  findStockAssignment,
  normalizeCategoryName,
} from "./stock-categories";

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
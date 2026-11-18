import { test } from "node:test";
import assert from "node:assert/strict";
import { investorChevronRows, investorSummary } from "../shared/investor-main-view";
import type { InvestorPosition } from "../shared/investor-view";

const row = (overrides: Partial<InvestorPosition> = {}): InvestorPosition => ({
  id: "test", name: "Synthetic stock", category: "Direct Stocks", section: "Stocks", currency: "INR",
  quantity: 550, purchaseValue: 161084, currentValue: 129739.5, purchaseDate: "2020-01-01",
  valuationDate: "2026-11-17", reportedXirr: 12, valuationBasis: "Cached dated market close", ...overrides,
});

test("shared main-table adapter retains prices and dates without exposing source fields", () => {
  const source = row();
  const [result] = investorChevronRows([{ ...source, secret: "never-copy", historyTools: "never-copy" } as InvestorPosition]);
  assert.equal(result.quantity, 550);
  assert.equal(result.avgCost, 161084 / 550);
  assert.equal(result.marketPrice, 235.89);
  assert.equal(result.gainValue, -31344.5);
  assert.equal(result.priceDate, "2026-11-17");
  assert.equal(result.irr, null);
  assert.equal("secret" in result, false);
  assert.equal("historyTools" in result, false);
  assert.equal("statementHistoryHoldingId" in result, false);
  assert.equal(source.currentValue, 129739.5);
});

test("missing and zero quantities never invent unit prices; zero cost remains valid", () => {
  for (const quantity of [null, 0, -1, Number.NaN]) {
    const [result] = investorChevronRows([row({ quantity })]);
    assert.equal(result.avgCost, null);
    assert.equal(result.marketPrice, null);
  }
  const [zero] = investorChevronRows([row({ purchaseValue: 0 })]);
  assert.equal(zero.avgCost, 0);
  assert.equal(zero.gainPct, null);
  assert.equal(investorChevronRows([row({ currentValue: null })])[0].gainValue, null);
});

test("filtered summaries keep currencies and incomplete cost/value coverage separate", () => {
  const result = investorSummary([
    row({ purchaseValue: 100, currentValue: 200 }),
    row({ id: "unknown", purchaseValue: 50, currentValue: null }),
    row({ id: "foreign", currency: "USD", purchaseValue: 10, currentValue: 20 }),
  ]);
  assert.deepEqual(result.currencies[0], {
    currency: "INR", positions: 2, currentValue: 200, purchaseValue: 150, gainValue: 100,
    valuedCount: 1, costedCount: 2, pairedCount: 1, partial: true,
  });
  assert.equal(result.currencies[1].currentValue, 20);
  assert.equal(result.categories.length, 2);
  assert.equal(result.categories[0].partial, true);
  assert.equal(investorSummary([row({ currentValue: null, purchaseValue: null })]).currencies[0].currentValue, null);
});

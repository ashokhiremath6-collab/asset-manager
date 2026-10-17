import { test } from "node:test";
import assert from "node:assert/strict";
import { datedStockFallbackValue } from "./dated-stock-fallback-value";
import { buildDatedStockHistory } from "./direct-stock-dated-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";

const today = "2026-10-17";
const current = {
  id: "power", portfolioId: "book", entityId: "owner", currency: "INR",
  companyName: "Triveni Power", isin: "INE2WKE01011", ticker: "TRIVENIPT",
  quantity: 100, currentValue: 64980, snapshotDate: "2026-09-15",
};
function security(holding = current) {
  return buildDirectEquityCompleteHistory({
    holdings: [{ ...holding, workingHistoryKey: holding.id }], ledgerRows: [], terminalDate: today, includeWorkingHistory: true,
  }).currencies.flatMap(c => c.securities)[0];
}
const currentValues = new Map([["power", {
  marketValue: 55720, priceDate: "2026-10-16", source: "current_stock_mark" as const,
}]]);
const input = () => ({
  security: security(), current: [current], currentValues,
  quantity: 80, date: "2026-09-17", today,
});

test("only approved Triveni Power uses today's unit price and preserves the actual observation date", () => {
  assert.deepEqual(datedStockFallbackValue(input()), {
    marketValue: 44576, priceDate: "2026-10-16", source: "approved_current_stock_estimate",
  });
  assert.equal(current.currentValue, 64980);
});

test("other securities use a genuine earlier statement mark, not today's price or purchase cost", () => {
  const h = { ...current, isin: "INE000A01000", ticker: null as any,
    companyName: "Other company", purchaseValue: 12 };
  const result = datedStockFallbackValue({ ...input(), security: security(h), current: [h] });
  assert.deepEqual(result, {
    marketValue: 51984, priceDate: "2026-09-15", source: "saved_stock_statement",
  });
  assert.equal(datedStockFallbackValue({ ...input(), security: security(h), current: [h], date: "2026-09-01" }), null);
});

test("owner, book, currency, ISIN conflicts and missing position links do not get a fallback", () => {
  for (const change of [
    { entityId: "other" }, { portfolioId: "other" }, { currency: "USD" },
    { isin: "INE000A01000" }, { workingHistoryIssue: "Conflicting identity" },
    { quantity: 0 },
  ]) assert.equal(datedStockFallbackValue({ ...input(), current: [{ ...current, ...change }] }), null);
  const s = security(); s.securityKey = "unlinked:power";
  assert.equal(datedStockFallbackValue({ ...input(), security: s }), null);
});

test("invalid or future current observations cannot authorize Triveni current-price estimates", () => {
  for (const mark of [
    { marketValue: NaN, priceDate: "2026-10-16" },
    { marketValue: 0, priceDate: "2026-10-16" },
    { marketValue: 55720, priceDate: "2026-10-18" },
  ]) {
    const result = datedStockFallbackValue({
      ...input(), currentValues: new Map([["power", { ...mark, source: "current_stock_mark" }]]),
    });
    // The earlier statement is still legitimate evidence, not a future quote.
    assert.equal(result?.source, "saved_stock_statement");
    assert.equal(result?.priceDate, "2026-09-15");
  }
});

test("bridge includes the approved current-price estimate and dated statement positions in both totals", async () => {
  const other = { ...current, id: "other", isin: null, ticker: null, companyName: "Unquoted company",
    currentValue: 10000 };
  const holdings = [current, other];
  const securities = buildDirectEquityCompleteHistory({
    holdings: holdings.map(h => ({ ...h, workingHistoryKey: h.id })), ledgerRows: [], terminalDate: today, includeWorkingHistory: true,
  }).currencies.flatMap(c => c.securities);
  const report = await buildDatedStockHistory({
    from: "2026-09-17", to: today, today, securities,
    value: async (security, quantity, date) => datedStockFallbackValue({
      security, quantity, date, today, current: holdings, currentValues,
    }),
  });
  assert.equal(report.complete, true);
  assert.equal(report.totals[0].startValue, 65720);
  assert.equal(report.totals[0].endValue, 65720);
  assert.equal(report.totals[0].excludedCount, 0);
  assert.equal(report.totals[0].estimatedCount, 2);
  const power = report.investments.find(row => row.currentHoldingId === "power")!;
  assert.equal(power.startValuationDate, "2026-10-16");
  assert.match(power.valuationNotes![0], /User-approved Triveni Power estimate/);
  assert.ok(power.irrPct != null && Math.abs(power.irrPct) < 1e-8);
});

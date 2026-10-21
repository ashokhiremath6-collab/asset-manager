import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDashboardMarketCap } from "../shared/dashboard-market-cap";

test("all approved assumptions use Dashboard equity values, not total wealth or native currency", () => {
  const result = buildDashboardMarketCap({
    PMS: 100, "Mutual Funds": 100, IIFL: 100, "Equity ETFs": 100, "Private Investments": 100,
    "Promoter Investments": 100, "Private Equity": 100, "Direct Equity": 100, LRS: 100,
    "Debt Funds": 200, "Real Estate": 300,
  }, 1400, [{ name: "Domestic stock", valueInr: 100, publicBucket: "Large Cap" }], [
    { name: "Foreign stock", investmentType: "ORDINARY SHARES", valueInr: 40, publicBucket: "Large Cap" },
    { name: "Foreign fund", investmentType: "MUTUAL FUNDS", valueInr: 30 },
    { name: "Bond", investmentType: "BONDS & DEBENTURES", valueInr: 20 },
    { name: "Note", investmentType: "ELN (OTHER)", valueInr: 10 },
  ]);
  assert.equal(result.totalEquity, 870);
  assert.deepEqual(result.buckets, { "Large Cap": 350, "Mid Cap": 145, "Small Cap": 375, "Unresolved stocks": 0 });
  assert.equal(result.publicValue, 140);
  assert.equal(result.assumedValue, 730);
  assert.equal(result.publicValue + result.assumedValue + result.unresolvedValue, result.totalEquity);
  assert.match(result.evidence.find(row => row.name === "Foreign fund")!.explanation, /fallback/);
  assert.ok(!result.evidence.some(row => row.name === "Bond" || row.name === "Note"));
});

test("LRS funds prefer a sourced, dated published allocation and fall back only when unavailable", () => {
  const result = buildDashboardMarketCap({ LRS: 200 }, 200, [], [
    { name: "Published fund", investmentType: "MUTUAL FUNDS", valueInr: 100,
      publishedAllocation: { large: 40, mid: 35, small: 25, sourceUrl: "https://example.org/factsheet", asOfDate: "2026-09-30" } },
    { name: "Invalid fund data", investmentType: "MUTUAL FUNDS", valueInr: 100,
      publishedAllocation: { large: 60, mid: 30, small: 30, sourceUrl: "https://example.org/factsheet", asOfDate: "2026-09-30" } },
  ]);
  assert.deepEqual(result.buckets, { "Large Cap": 140, "Mid Cap": 35, "Small Cap": 25, "Unresolved stocks": 0 });
  assert.equal(result.publicValue, 100);
  assert.equal(result.assumedValue, 100);
  assert.match(result.evidence[0].explanation, /2026-09-30.*https/);
});

test("missing stock evidence stays explicit, not an unauthorized large-cap assumption", () => {
  const result = buildDashboardMarketCap({ "Direct Equity": 100, LRS: 20 }, 120,
    [{ name: "Unresolved stock", valueInr: 90 }],
    [{ name: "Unresolved LRS stock", investmentType: "ORDINARY SHARES", valueInr: 20 }]);
  assert.equal(result.buckets["Unresolved stocks"], 120);
  assert.equal(result.assumedValue, 0);
  assert.equal(result.evidence.length, 3);
});

test("empty and non-equity-only selections are empty without inventing cap allocations", () => {
  assert.equal(buildDashboardMarketCap({}, 0, [], []).totalEquity, 0);
  assert.equal(buildDashboardMarketCap({ "Real Estate": 100, "Bank Cash": 20 }, 120, [], []).totalEquity, 0);
  assert.throws(() => buildDashboardMarketCap({ LRS: 100 }, 100, [], []), /same Dashboard valuation basis/);
});

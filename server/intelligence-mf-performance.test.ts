import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateScopedFundPerformance, navPeriodReturn } from "./intelligence-mf-performance";
import type { AmfiScheme } from "./mf-data";

const scheme: AmfiScheme = { code: "123", schemeName: "Example Equity Direct Growth", navName: "Example Equity Direct Growth",
  schemeCategory: "Equity Scheme - Flexi Cap Fund", schemeType: "Open Ended", amc: "Example",
  launchDate: "", isinGrowth: "INF000000001", isinPayout: null, isinReinvestment: null };
const query = { target: "", months: 24, openingDate: null, endDate: null, equityOnly: true, offset: 0 };
const deps = {
  master: async () => new Map([["123", scheme]]),
  history: async () => ({ status: "SUCCESS", meta: { scheme_code: 123, scheme_name: scheme.schemeName,
    fund_house: "Example", scheme_type: "", scheme_category: scheme.schemeCategory },
  data: [{ date: "13-09-2024", nav: "100" }, { date: "11-09-2026", nav: "144" }] }),
};
test("two-year scheme history answers without an old investor statement or cash flows", async () => {
  const result = await calculateScopedFundPerformance([{ name: scheme.schemeName, schemeCode: "123", statementDate: "2026-08-02" }],
    query, "2026-09-13", deps);
  assert.ok("rows" in result);
  const row = result.rows![0];
  assert.equal(row.status, "ok");
  assert.equal("totalReturnPct" in row && row.totalReturnPct, 43.99999999999999);
  assert.equal("closingDate" in row && row.closingDate, "2026-09-11");
  assert.match(result.basis!, /NOT personal XIRR/);
});
test("missing opening NAV is not reconstructed from latest NAV", () => {
  const result = navPeriodReturn([{ date: "02-08-2026", nav: "120" }], "2024-09-13", "2026-09-13");
  assert.equal(result.status, "unavailable");
});
test("bad dates, nonpositive values, and future NAVs are not accepted as evidence", () => {
  const result = navPeriodReturn([{ date: "31-02-2024", nav: "100" }, { date: "13-09-2024", nav: "0" },
    { date: "14-09-2026", nav: "144" }], "2024-09-13", "2026-09-13");
  assert.equal(result.status, "unavailable");
});
test("a stale latest NAV is labelled rather than extrapolated to today", () => {
  const result = navPeriodReturn([{ date: "13-09-2024", nav: "100" }, { date: "02-08-2026", nav: "120" }],
    "2024-09-13", "2026-09-13");
  assert.equal(result.closingDate, "2026-08-02");
  assert.equal(result.closingLagDays, 42);
});
test("conflicting direct/regular scheme link is rejected before fetching NAV", async () => {
  const result = await calculateScopedFundPerformance([{ name: "Example Equity Regular Growth", schemeCode: "123", statementDate: "2026-08-02" }],
    query, "2026-09-13", { ...deps, history: async () => { throw new Error("Must not fetch"); } });
  assert.ok("rows" in result);
  assert.match(result.rows![0].reason!, /direct\/regular/);
});
test("distribution options cannot masquerade as growth total returns", async () => {
  const result = await calculateScopedFundPerformance([{ name: "Example Equity Direct IDCW", schemeCode: "123", statementDate: "2026-08-02" }],
    query, "2026-09-13", deps);
  assert.ok("rows" in result);
  assert.match(result.rows![0].reason!, /omits distributions/);
});
test("unlinked holdings and service outages have different actionable reasons", async () => {
  const result = await calculateScopedFundPerformance([
    { name: "Unlinked", statementDate: "2026-08-02" },
    { name: scheme.schemeName, schemeCode: "123", statementDate: "2026-08-02" },
  ], query, "2026-09-13", { ...deps, history: async () => null });
  assert.ok("rows" in result);
  assert.match(result.rows![0].reason!, /scheme code or ISIN/);
  assert.match(result.rows![1].reason!, /service unavailable/);
});
test("confirmed non-equity schemes are excluded", async () => {
  const result = await calculateScopedFundPerformance([{ name: scheme.schemeName, schemeCode: "123", statementDate: "2026-08-02" }],
    query, "2026-09-13", { ...deps, master: async () => new Map([["123", { ...scheme, schemeCategory: "Debt Scheme" }]]) });
  assert.ok("rows" in result);
  assert.equal(result.rows!.length, 0);
  assert.equal(result.excludedNonEquity, 1);
});
test("invalid explicit dates reject rather than normalizing into a different month", async () => {
  await assert.rejects(calculateScopedFundPerformance([], { ...query, endDate: "2026-02-31" }, "2026-09-13", deps), SyntaxError);
});
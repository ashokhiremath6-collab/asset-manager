import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync("server/routes.ts", "utf8");
const section = (start: string, end: string) => {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `route section ${start} must exist`);
  return source.slice(from, to);
};

test("portfolio-facing live routes share persisted FX valuation and never call dated provider", () => {
  const foreignRoute = section('app.get("/api/portfolios/foreign-summary"', 'const lrsEntryBodySchema');
  assert.match(foreignRoute, /calculateAuthoritativeLrsHeadline\(\s*await loadAuthoritativeLrsHoldings/);
  assert.doesNotMatch(foreignRoute, /getDatedFxRate|totalValue:\s*.*snapshot\.totalValue/);
  const routes = [
    section('const computeAuthoritativeLrsHoldings =', 'app.get("/api/portfolios/lrs-holdings"'),
    section('app.get("/api/snapshots/:id/holdings"', 'app.delete("/api/snapshots/:id"'),
    section('app.get("/api/dashboard"', '// ─── Performance Scorecard'),
    section('app.get("/api/family-groups/summary"', 'app.patch("/api/family-groups/:id"'),
  ];
  for (const route of routes) {
    assert.match(route, /valueLiveHolding/);
    assert.match(route, /getPersistedClosingFxRate/);
    assert.doesNotMatch(route, /getDatedFxRate\(currency,\s*currentIstIsoDate/);
  }
  const lrsRoute = section('app.get("/api/portfolios/lrs-holdings"', 'app.get("/api/lrs/headline"');
  assert.match(lrsRoute, /loadAuthoritativeLrsHoldings\(tenantId, getUserId\(req\)\)/);
});

test("current closing-rate lookup contains no fixed or one-to-one foreign fallback", () => {
  const lookup = section(
    "async function getPersistedClosingFxRate",
    "export async function fetchClosingQuotes",
  );
  assert.match(lookup, /getLiveQuotes/);
  assert.match(lookup, /status: "unavailable"/);
  assert.doesNotMatch(lookup, /83\.5|62\.5|EURINR:\s*91|GBPINR:\s*106/);
  assert.doesNotMatch(lookup, /\|\|\s*1/);
});
import test from "node:test";
import assert from "node:assert/strict";
import { screenerChartCompanyId, parseScreenerPricePoints, fetchScreenerPriceHistory } from "./screener-price-history";

test("chart identity is not confused with warehouse identity", () => {
  assert.equal(screenerChartCompanyId('<div data-warehouse-id="3596" data-company-id="2936">'), "2936");
  assert.throws(() => screenerChartCompanyId('<div data-warehouse-id="3596">'));
});

test("reads only dated positive Price observations, not volume or missing values", () => {
  assert.deepEqual(parseScreenerPricePoints({ datasets: [
    { metric: "Volume", values: [["2026-11-01", 90000]] },
    { metric: "Price", values: [
      ["2026-11-02", "875.05"], ["2026-11-01", 870],
      ["2026-11-03", null], ["2026-11-04", ""], ["2026-11-05", -1],
      ["2026-02-30", 100], ["invalid", 100],
    ] },
  ] }), [{ date: "2026-11-01", price: 870 }, { date: "2026-11-02", price: 875.05 }]);
  assert.throws(() => parseScreenerPricePoints({ datasets: [] }));
});

test("requests Screener's chart for the page's company id and requested period", async () => {
  const urls: string[] = [];
  const signals: AbortSignal[] = [];
  const fetcher = (async (url: any, options: any) => {
    urls.push(String(url)); signals.push(options.signal);
    return urls.length === 1
      ? new Response('<div data-company-id="2936" data-warehouse-id="3596">')
      : Response.json({ datasets: [{ metric: "Price", values: [["2026-11-16", "875.05"]] }] });
  }) as typeof fetch;
  const result = await fetchScreenerPriceHistory("ANTELOPUS", 365, fetcher);
  assert.equal(urls[1], "https://www.screener.in/api/company/2936/chart/?q=Price&days=365");
  assert.equal(signals[0], signals[1]);
  assert.equal(result.source, "Screener.in");
  assert.equal(result.asOf, "2026-11-16");
  assert.equal(result.points[0].price, 875.05);
});

test("upstream errors fail explicitly, with no substitute data source", async () => {
  await assert.rejects(fetchScreenerPriceHistory("ANTELOPUS", 30, (async () =>
    new Response("", { status: 503 })) as typeof fetch));
  await assert.rejects(fetchScreenerPriceHistory("../other", 30));
  await assert.rejects(fetchScreenerPriceHistory("ANTELOPUS", 123));
});

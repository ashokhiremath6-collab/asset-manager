import test from "node:test";
import assert from "node:assert/strict";
import { parseLrsPriceHistory, fetchLrsPriceHistory } from "./lrs-price-history";

function fixture(currency = "USD") {
  return { chart: { result: [{
    meta: { currency, exchangeTimezoneName: "America/New_York" },
    timestamp: [Date.parse("2020-01-02T21:00:00Z") / 1000, Date.parse("2020-01-03T21:00:00Z") / 1000],
    indicators: { quote: [{ close: [120.25, 121.75] }] },
  }] } };
}

test("LRS history preserves source currency and dated closes", () => {
  const result = parseLrsPriceHistory(fixture(), "AAPL", 365);
  assert.equal(result.source, "Yahoo Finance");
  assert.equal(result.currency, "USD");
  assert.deepEqual(result.points, [{ date: "2020-01-02", price: 120.25 }, { date: "2020-01-03", price: 121.75 }]);
});

test("pence are not silently converted to pounds or rupees", () => {
  const result = parseLrsPriceHistory(fixture("GBp"), "TEST.L", 30);
  assert.equal(result.currency, "GBp");
  assert.equal(result.points[0].price, 120.25);
});

test("missing observations are not fabricated and missing currency fails explicitly", () => {
  const value = fixture();
  (value.chart.result[0].indicators.quote[0].close as any[])[0] = null;
  assert.equal(parseLrsPriceHistory(value, "AAPL", 365).points.length, 1);
  assert.throws(() => parseLrsPriceHistory(fixture(""), "AAPL", 365));
  assert.throws(() => parseLrsPriceHistory({ chart: { error: {} } }, "AAPL", 365));
});

test("exchange date is used instead of UTC day; today's candle is excluded", () => {
  const value = fixture();
  value.chart.result[0].timestamp = [Date.parse("2020-01-03T00:30:00Z") / 1000, Date.now() / 1000];
  const result = parseLrsPriceHistory(value, "AAPL", 365);
  assert.deepEqual(result.points, [{ date: "2020-01-02", price: 120.25 }]);
});

test("all history starts at epoch and provider failures do not substitute another source", async () => {
  let url = "";
  await fetchLrsPriceHistory("AAPL", 10000, (async (input: any) => {
    url = String(input); return Response.json(fixture());
  }) as typeof fetch);
  assert.match(url, /period1=0&/);
  await assert.rejects(fetchLrsPriceHistory("AAPL", 365, (async () => new Response("", { status: 429 })) as typeof fetch));
});

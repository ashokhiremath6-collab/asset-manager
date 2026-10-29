import assert from "node:assert/strict";
import test from "node:test";
import { fetchIndianMarketQuote, fetchTriveniMarketQuote } from "./triveni-market-quote";

test("independent Triveni chart quotes preserve price date and reject mismatched evidence", async () => {
  const now = new Date("2026-10-14T12:00:00Z");
  const meta = { symbol: "TRIVENIPT.NS", currency: "INR",
    regularMarketPrice: 617.35, regularMarketTime: now.getTime() / 1000 - 60 };
  const result = { meta, timestamp: [Date.parse("2026-10-14T03:45:00Z") / 1000],
    indicators: { quote: [{ close: [617.35] }] } };
  const fetcher = (async () => Response.json({ chart: { result: [result] } })) as typeof fetch;
  assert.deepEqual(await fetchTriveniMarketQuote("TRIVENIPT.NS", now, fetcher),
    { price: 617.35, currency: "INR", source: "yahoo",
      observedAt: "2026-10-14T03:45:00.000Z", priceBasis: "completed-close" });
  assert.equal(await fetchTriveniMarketQuote("TRIVENI.NS", now, fetcher), undefined);
  assert.equal(await fetchTriveniMarketQuote("TRITURBINE.NS", now, fetcher), undefined);
  result.timestamp[0] = now.getTime() / 1000 + 60;
  assert.equal(await fetchTriveniMarketQuote("TRIVENIPT.NS", now, fetcher), undefined);
  result.timestamp[0] = now.getTime() / 1000 - 60;
  meta.currency = "USD";
  assert.equal(await fetchTriveniMarketQuote("TRIVENIPT.NS", now, fetcher), undefined);
});

test("Triveni independent fallback ignores current-session prices and uses the prior candle", async () => {
  const now = new Date("2026-10-22T05:30:00Z");
  const result = {
    meta: { symbol: "TRIVENIPT.NS", currency: "INR", regularMarketPrice: 99999 },
    timestamp: [Date.parse("2026-10-21T03:45:00Z") / 1000, Date.parse("2026-10-22T03:45:00Z") / 1000],
    indicators: { quote: [{ close: [490, 99999] }] },
  };
  const fetcher = (async () => Response.json({ chart: { result: [result] } })) as typeof fetch;
  assert.equal((await fetchTriveniMarketQuote("TRIVENIPT.NS", now, fetcher))?.price, 490);
});

test("Carborundum independent close validates identity, currency and completed date", async () => {
  const now = new Date("2026-10-29T05:30:00Z");
  const result = {
    meta: { symbol: "CARBORUNIV.NS", currency: "INR", regularMarketPrice: 99999 },
    timestamp: [Date.parse("2026-10-28T03:45:00Z") / 1000, Date.parse("2026-10-29T03:45:00Z") / 1000],
    indicators: { quote: [{ close: [1086.2, 99999] }] },
  };
  const fetcher = (async () => Response.json({ chart: { result: [result] } })) as typeof fetch;
  const quote = await fetchIndianMarketQuote("CARBORUNIV.NS", now, fetcher);
  assert.equal(quote?.price, 1086.2);
  assert.equal(quote?.observedAt, "2026-10-28T03:45:00.000Z");
  assert.equal(quote?.priceBasis, "completed-close");
  assert.equal(await fetchIndianMarketQuote("CARBORUNDUM.NS", now, fetcher), undefined);
  assert.equal(await fetchIndianMarketQuote("../CARBORUNIV.NS", now, fetcher), undefined);
  result.meta.currency = "USD";
  assert.equal(await fetchIndianMarketQuote("CARBORUNIV.NS", now, fetcher), undefined);
});

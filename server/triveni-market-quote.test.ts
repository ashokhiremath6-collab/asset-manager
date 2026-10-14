import assert from "node:assert/strict";
import test from "node:test";
import { fetchTriveniMarketQuote } from "./triveni-market-quote";

test("independent Triveni chart quotes preserve price date and reject mismatched evidence", async () => {
  const now = new Date("2026-10-14T12:00:00Z");
  const meta = { symbol: "TRIVENIPT.NS", currency: "INR",
    regularMarketPrice: 617.35, regularMarketTime: now.getTime() / 1000 - 60 };
  const fetcher = (async () => Response.json({ chart: { result: [{ meta }] } })) as typeof fetch;
  assert.deepEqual(await fetchTriveniMarketQuote("TRIVENIPT.NS", now, fetcher),
    { price: 617.35, currency: "INR", source: "yahoo", observedAt: "2026-10-14T11:59:00.000Z" });
  assert.equal(await fetchTriveniMarketQuote("TRIVENI.NS", now, fetcher), undefined);
  assert.equal(await fetchTriveniMarketQuote("TRITURBINE.NS", now, fetcher), undefined);
  meta.regularMarketTime = now.getTime() / 1000 + 60;
  assert.equal(await fetchTriveniMarketQuote("TRIVENIPT.NS", now, fetcher), undefined);
  meta.regularMarketTime = now.getTime() / 1000 - 60;
  meta.currency = "USD";
  assert.equal(await fetchTriveniMarketQuote("TRIVENIPT.NS", now, fetcher), undefined);
});

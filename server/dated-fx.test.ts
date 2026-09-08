import assert from "node:assert/strict";
import test from "node:test";
import { clearDatedFxCacheForTests, getDatedFxRate } from "./dated-fx";

function yahooResponse(
  rows: Array<[string, number]>,
  meta: { symbol?: string; currency?: string; exchangeTimezoneName?: string } = {},
) {
  return async () => ({
    ok: true,
    async json() {
      return { chart: { result: [{
        meta: {
          symbol: meta.symbol ?? "USDINR=X",
          currency: meta.currency ?? "INR",
          exchangeTimezoneName: meta.exchangeTimezoneName ?? "Asia/Kolkata",
        },
        timestamp: rows.map(([date]) => Date.parse(`${date}T00:00:00Z`) / 1000),
        indicators: { quote: [{ close: rows.map(([, rate]) => rate) }] },
      }] } };
    },
  });
}

test("INR dated FX is one without a network request", async () => {
  clearDatedFxCacheForTests();
  let calls = 0;
  const result = await getDatedFxRate("INR", "2025-01-04", {
    fetcher: async () => { calls++; throw new Error("must not fetch"); },
  });
  assert.equal(calls, 0);
  assert.deepEqual(result, {
    status: "available", currency: "INR", rateToInr: 1,
    requestedDate: "2025-01-04", date: "2025-01-04",
    source: "Indian rupee (identity rate)",
  });
});

test("dated FX reports the actual nearest on-or-before weekend quote", async () => {
  clearDatedFxCacheForTests();
  const result = await getDatedFxRate("USD", "2025-01-05", {
    fetcher: yahooResponse([["2025-01-03", 85.7]]),
  });
  assert.equal(result.status, "available");
  assert.equal(result.rateToInr, 85.7);
  assert.equal(result.date, "2025-01-03");
  assert.match(result.source, /Yahoo Finance USDINR=X/);
});

test("dated FX does not use quotes older than seven days", async () => {
  clearDatedFxCacheForTests();
  const result = await getDatedFxRate("USD", "2025-01-10", {
    fetcher: yahooResponse([["2025-01-02", 84]]),
  });
  assert.equal(result.status, "unavailable");
  assert.equal(result.rateToInr, null);
  assert.equal(result.date, null);
});

test("failed historical lookup is explicitly unavailable without a fixed fallback", async () => {
  clearDatedFxCacheForTests();
  const result = await getDatedFxRate("EUR", "2020-04-01", {
    fetcher: async () => ({ ok: false, async json() { return {}; } }),
  });
  assert.equal(result.status, "unavailable");
  assert.equal(result.rateToInr, null);
  assert.match(result.message || "", /No exchange-rate quote/);
});

test("one annual fetch serves disjoint and intermediate dates without a false coverage gap", async () => {
  clearDatedFxCacheForTests();
  let calls = 0;
  const response = yahooResponse([
    ["2025-01-10", 85],
    ["2025-03-10", 86],
    ["2025-06-10", 87],
  ]);
  const fetcher = async (input: string, init?: RequestInit) => {
    calls++;
    return response(input, init);
  };
  assert.equal((await getDatedFxRate("USD", "2025-01-10", { fetcher })).rateToInr, 85);
  assert.equal((await getDatedFxRate("USD", "2025-06-10", { fetcher })).rateToInr, 87);
  assert.equal((await getDatedFxRate("USD", "2025-03-10", { fetcher })).rateToInr, 86);
  assert.equal(calls, 1);
});

test("Yahoo pair metadata must identify the requested INR quote", async () => {
  clearDatedFxCacheForTests();
  const wrongPair = await getDatedFxRate("USD", "2025-01-03", {
    fetcher: yahooResponse([["2025-01-03", 1.2]], {
      symbol: "USDEUR=X",
      currency: "EUR",
    }),
  });
  assert.equal(wrongPair.status, "unavailable");
  assert.equal(wrongPair.rateToInr, null);
});

test("quote dates are derived in Yahoo's declared exchange timezone", async () => {
  clearDatedFxCacheForTests();
  const fetcher = async () => ({
    ok: true,
    async json() {
      return { chart: { result: [{
        meta: { symbol: "USDINR=X", currency: "INR", exchangeTimezoneName: "Asia/Kolkata" },
        timestamp: [Date.parse("2025-01-02T20:00:00Z") / 1000],
        indicators: { quote: [{ close: [85.25] }] },
      }] } };
    },
  });
  const result = await getDatedFxRate("USD", "2025-01-03", { fetcher });
  assert.equal(result.date, "2025-01-03");
  assert.equal(result.rateToInr, 85.25);
});

test("failed annual lookups are short-cached to avoid outage hammering", async () => {
  clearDatedFxCacheForTests();
  let calls = 0;
  const fetcher = async () => {
    calls++;
    return { ok: false, async json() { return {}; } };
  };
  await getDatedFxRate("EUR", "2025-02-01", { fetcher });
  await getDatedFxRate("EUR", "2025-08-01", { fetcher });
  assert.equal(calls, 1);
});
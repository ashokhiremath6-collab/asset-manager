import assert from "node:assert/strict";
import test from "node:test";
import { resolvePersistedFxQuote } from "./persisted-fx";

test("daily INR FX candle retains its London trading date across the UTC midnight boundary", () => {
  const result = resolvePersistedFxQuote("USD", "2026-10-22", {
    price: 94.71, currency: "INR", observedAt: "2026-10-20T23:00:00Z",
    priceBasis: "completed-close",
  });
  assert.equal(result.status, "available");
  assert.equal(result.date, "2026-10-21");
  assert.equal(result.rateToInr, 94.71);
});

test("persisted FX reports its rate-specific observation date", () => {
  const result = resolvePersistedFxQuote("SGD", "2025-06-10", {
    price: 65, currency: "INR", source: "yahoo", observedAt: "2025-06-09T11:00:00.000Z",
  });
  assert.equal(result.status, "available");
  assert.equal(result.date, "2025-06-09");
  assert.equal(result.rateToInr, 65);
  assert.equal(result.valuation?.asOfDate, "2025-06-09");
  assert.equal(result.valuation?.status, "stale");
});

test("partial refresh cannot relabel stale FX with a newer global date", () => {
  const result = resolvePersistedFxQuote("SGD", "2025-06-10", {
    price: 65, currency: "INR", source: "yahoo", observedAt: "2025-05-30T11:00:00.000Z",
  });
  assert.equal(result.status, "unavailable");
  assert.equal(result.date, null);
  assert.equal(result.rateToInr, null);
  assert.equal(result.valuation?.status, "unavailable");
});

test("missing or future persisted observation date is unavailable", () => {
  assert.equal(resolvePersistedFxQuote("USD", "2025-06-10", {
    price: 85, currency: "INR",
  }).status, "unavailable");
  assert.equal(resolvePersistedFxQuote("USD", "2025-06-10", {
    price: 85, currency: "INR", observedAt: "2025-06-11",
  }).status, "unavailable");
});
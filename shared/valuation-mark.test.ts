import assert from "node:assert/strict";
import test from "node:test";
import { buildValuationMark, summarizeValuations } from "./valuation-mark";

const now = new Date("2026-09-15T12:00:00.000Z");

test("dated market evidence is current only at or after its expected date", () => {
  assert.equal(buildValuationMark({
    value: 100,
    currency: "usd",
    asOfDate: "2026-09-15",
    source: "market-close",
    expectedDate: "2026-09-15",
  }, now).status, "current");
  assert.equal(buildValuationMark({
    value: 100,
    currency: "USD",
    asOfDate: "2026-09-12",
    source: "market-close",
    expectedDate: "2026-09-15",
  }, now).status, "stale");
});

test("missing, non-finite, invalid, and future evidence is never promoted", () => {
  assert.equal(buildValuationMark({
    value: 100,
    currency: "INR",
    asOfDate: null,
    source: "statement",
  }, now).status, "undated");
  assert.equal(buildValuationMark({
    value: Number.NaN,
    currency: "INR",
    asOfDate: "2026-09-15",
    source: "market-close",
  }, now).status, "unavailable");
  assert.equal(buildValuationMark({
    value: 100,
    currency: "INR",
    asOfDate: "2026-09-16",
    source: "market-close",
  }, now).status, "unavailable");
});

test("statement/manual marks remain separately counted and cannot complete live coverage", () => {
  const marks = [
    buildValuationMark({
      value: 100, currency: "INR", asOfDate: "2026-09-15",
      source: "market-close", expectedDate: "2026-09-15",
    }, now),
    buildValuationMark({
      value: 50, currency: "INR", asOfDate: "2026-09-15",
      source: "statement", expectedDate: "2026-09-15",
    }, now),
    buildValuationMark({
      value: 25, currency: "INR", asOfDate: null,
      source: "manual",
    }, now),
  ];
  assert.deepEqual(summarizeValuations(marks), {
    marketCurrent: 1,
    marketTotal: 1,
    current: 2,
    stale: 0,
    undated: 1,
    unavailable: 0,
    statement: 1,
    manual: 1,
    total: 3,
    complete: false,
  });
});

test("stale or unavailable FX downgrades a live quote without changing its native value", () => {
  const stale = buildValuationMark({
    value: 100,
    currency: "USD",
    asOfDate: "2026-09-15",
    source: "market-close",
    expectedDate: "2026-09-15",
    fx: { asOfDate: "2026-09-12", status: "stale", source: "persisted FX" },
  }, now);
  assert.equal(stale.value, 100);
  assert.equal(stale.status, "stale");
  assert.equal(stale.fx?.status, "stale");

  assert.equal(buildValuationMark({
    value: 100,
    currency: "USD",
    asOfDate: "2026-09-15",
    source: "market-close",
    expectedDate: "2026-09-15",
    fx: { asOfDate: null, status: "unavailable", source: null },
  }, now).status, "unavailable");
});

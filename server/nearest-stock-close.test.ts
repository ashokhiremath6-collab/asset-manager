import { test } from "node:test";
import assert from "node:assert/strict";
import { stockCloseOnOrBefore } from "./historical-gains-valuation";

const quote = (date: string, close: number) => ({ date: new Date(`${date}T00:00:00Z`), close });
const base = { symbol: "EXAMPLE.NS", date: "2026-09-06", currency: "INR" };
test("holiday uses the closest earlier trading close, never the following working day", async () => {
  const result = await stockCloseOnOrBefore({ ...base, nearestPrior: true,
    fetchChart: async () => ({ meta: { currency: "INR" }, quotes: [
      quote("2026-09-07", 120), quote("2026-09-03", 98), quote("2026-09-04", 100),
    ] }) });
  assert.equal(result?.priceDate, "2026-09-04");
  assert.equal(result?.marketValue, 100);
});
test("empty recent window automatically expands to all available earlier daily history", async () => {
  const calls: string[] = [];
  const result = await stockCloseOnOrBefore({ ...base, nearestPrior: true, fetchChart: async start => {
    calls.push(start);
    return { meta: { currency: "INR" }, quotes: calls.length === 1 ? [] : [
      quote("2026-05-01", 80), quote("2026-07-24", 91), quote("2026-09-07", 120),
    ] };
  } });
  assert.deepEqual(calls, ["2026-08-27", "1970-01-01"]);
  assert.equal(result?.priceDate, "2026-07-24");
  assert.equal(result?.marketValue, 91);
});
test("strict consumers retain freshness limits; nearest policy accepts genuine older prices", async () => {
  const fetchChart = async () => ({ meta: { currency: "INR" }, quotes: [quote("2026-08-01", 90)] });
  assert.equal(await stockCloseOnOrBefore({ ...base, fetchChart }), null);
  assert.equal((await stockCloseOnOrBefore({ ...base, fetchChart, nearestPrior: true }))?.marketValue, 90);
});
test("wrong currencies and future-only prices are never used as approximations", async () => {
  assert.equal(await stockCloseOnOrBefore({ ...base, nearestPrior: true,
    fetchChart: async () => ({ meta: { currency: "USD" }, quotes: [quote("2026-09-04", 90)] }) }), null);
  assert.equal(await stockCloseOnOrBefore({ ...base, nearestPrior: true,
    fetchChart: async () => ({ meta: { currency: "INR" }, quotes: [quote("2026-09-07", 90)] }) }), null);
});
test("a transient recent-window failure retries once using the wider historical request", async () => {
  let calls = 0;
  const result = await stockCloseOnOrBefore({ ...base, nearestPrior: true, fetchChart: async () => {
    if (++calls === 1) throw new Error("Transient provider failure");
    return { meta: { currency: "INR" }, quotes: [quote("2026-09-04", 90)] };
  } });
  assert.equal(calls, 2);
  assert.equal(result?.marketValue, 90);
});
import test from "node:test";
import assert from "node:assert/strict";
import { fetchMfNavWindow } from "./mf-nav-window";
import { historicalHoldingValue } from "./historical-gains-valuation";
import { datedNavCache } from "./dated-nav-cache";

test.beforeEach(t => {
  t.mock.method(datedNavCache, "read", async () => null);
  t.mock.method(datedNavCache, "write", async () => {});
});

const response = (code = "102920", data = [{ date: "22-09-2025", nav: "263.35000" }]) =>
  new Response(JSON.stringify({ status: "SUCCESS", meta: { scheme_code: Number(code) }, data }));

test("Canara dated valuation requests only its exact scheme and seven-day window", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const request = new URL(url);
    assert.equal(request.pathname, "/mf/102920");
    assert.equal(request.searchParams.get("startDate"), "2025-09-15");
    assert.equal(request.searchParams.get("endDate"), "2025-09-22");
    return response();
  });
  const result = await historicalHoldingValue({ id: "test", name: "Funds", type: "MUTUAL_FUND" },
    { companyName: "Canara", schemeCode: "102920", quantity: 10 }, "2025-09-22",
    { reportRetryableMfErrors: true });
  assert.equal(result?.marketValue, 2633.5);
  assert.equal(result?.priceDate, "2025-09-22");
});

test("folios share a pending window request", async (t) => {
  let count = 0;
  t.mock.method(globalThis, "fetch", async () => { count++; return response(); });
  const results = await Promise.all([fetchMfNavWindow("102920", "2025-09-22"), fetchMfNavWindow("102920", "2025-09-22")]);
  assert.equal(count, 1);
  assert.equal(results[0]?.data[0].nav, "263.35000");
});

test("a later report reuses verified dated NAVs without another provider request", async (t) => {
  let saved: string | null = null;
  let requests = 0;
  t.mock.method(datedNavCache, "read", async () => saved);
  t.mock.method(datedNavCache, "write", async (_key: string, value: string) => { saved = value; });
  t.mock.method(globalThis, "fetch", async () => { requests++; return response(); });
  const first = await fetchMfNavWindow("102920", "2025-09-22");
  assert.ok(saved);
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Provider unavailable"); });
  assert.deepEqual(await fetchMfNavWindow("102920", "2025-09-22"), first);
  assert.equal(requests, 1);
});

test("wrong-date or wrong-scheme cached evidence is rejected and failed requests are not saved", async (t) => {
  let saves = 0;
  t.mock.method(datedNavCache, "read", async () => JSON.stringify({
    schemeCode: "999999", boundaryDate: "2025-09-22", data: [{ date: "23-09-2025", nav: "999" }],
  }));
  t.mock.method(datedNavCache, "write", async () => { saves++; });
  t.mock.method(globalThis, "fetch", async () => response("999999"));
  assert.equal(await fetchMfNavWindow("102920", "2025-09-22"), null);
  assert.equal(saves, 0);
});

test("temporary errors retry; failed requests can subsequently recover", async (t) => {
  let count = 0;
  t.mock.method(globalThis, "fetch", async () => ++count < 3 ? new Response("", { status: 503 }) : response());
  assert.ok(await fetchMfNavWindow("102920", "2025-09-22"));
  assert.equal(count, 3);
});

test("wrong schemes fail closed; a successful empty range is genuine missing coverage", async (t) => {
  let empty = false;
  t.mock.method(globalThis, "fetch", async () => empty ? response("102920", []) : response("999999"));
  assert.equal(await fetchMfNavWindow("102920", "2025-09-22"), null);
  empty = true;
  assert.deepEqual(await fetchMfNavWindow("102920", "2025-09-22"), { data: [] });
});

test("out-of-window and future NAVs are not used even if provider ignores range parameters", async (t) => {
  t.mock.method(globalThis, "fetch", async () => response("902920", [
    { date: "23-09-2025", nav: "264" }, { date: "14-09-2025", nav: "260" },
  ]));
  const result = await historicalHoldingValue({ id: "test", name: "Funds", type: "MUTUAL_FUND" },
    { companyName: "Fund", schemeCode: "902920", quantity: 10 }, "2025-09-22",
    { reportRetryableMfErrors: true });
  assert.equal(result, null);
});
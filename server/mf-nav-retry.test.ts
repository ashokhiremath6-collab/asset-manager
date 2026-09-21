import test from "node:test";
import assert from "node:assert/strict";
import { fetchNavHistory } from "./mf-data";
import { historicalHoldingValue, RetryableMfNavError } from "./historical-gains-valuation";

const history = (code: string) => ({ status: "SUCCESS", meta: { scheme_code: Number(code) },
  data: [{ date: "02-09-2026", nav: "123.45" }] });

test("concurrent history requests share one upstream fetch", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    await new Promise(resolve => setTimeout(resolve, 10));
    return new Response(JSON.stringify(history("900000001")));
  });
  const results = await Promise.all(Array.from({ length: 6 }, () => fetchNavHistory("900000001", 0)));
  assert.equal(calls, 1);
  assert.ok(results.every(result => result?.data[0].nav === "123.45"));
});

test("transient historical failures do not poison later valuation requests", async (t) => {
  let ok = false;
  t.mock.method(globalThis, "fetch", async () => ok
    ? new Response(JSON.stringify(history("900000002")))
    : new Response("", { status: 400 }));
  const portfolio = { id: "test", name: "Test", type: "MUTUAL_FUND" };
  const holding = { companyName: "Test", quantity: 2, schemeCode: "900000002" };
  await assert.rejects(historicalHoldingValue(portfolio, holding, "2026-09-02",
    { reportRetryableMfErrors: true }), RetryableMfNavError);
  assert.equal(await historicalHoldingValue(portfolio, holding, "2026-09-02"), null);
  ok = true;
  const value = await historicalHoldingValue(portfolio, holding, "2026-09-02",
    { reportRetryableMfErrors: true });
  assert.equal(value?.marketValue, 246.9);
  assert.equal(value?.priceDate, "2026-09-02");
  assert.equal(await historicalHoldingValue(portfolio, holding, "2026-09-15"), null);
});

test("rate limits and upstream server failures retry before succeeding", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return calls < 3 ? new Response("", { status: calls === 1 ? 429 : 503 })
      : new Response(JSON.stringify(history("900000003")));
  });
  assert.ok(await fetchNavHistory("900000003"));
  assert.equal(calls, 3);
});
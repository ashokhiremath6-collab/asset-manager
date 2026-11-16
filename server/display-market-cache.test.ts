import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { loadMarketCacheForDisplay } from "./display-market-cache";

test("warm display reads return without waiting for a stalled reload", async () => {
  let refreshes = 0;
  let complete!: () => void;
  const pending = new Promise<void>(resolve => { complete = resolve; });
  await loadMarketCacheForDisplay(true, () => { refreshes++; return pending; });
  assert.equal(refreshes, 1);
  complete();
});

test("cold displays wait for initialization rather than inventing prices", async () => {
  let complete!: () => void;
  let finished = false;
  const pending = new Promise<void>(resolve => { complete = resolve; });
  const read = loadMarketCacheForDisplay(false, () => pending).then(() => { finished = true; });
  await Promise.resolve();
  assert.equal(finished, false);
  complete();
  await read;
  assert.equal(finished, true);
});

test("warm refresh rejection is contained; cold initialization failures propagate", async () => {
  await loadMarketCacheForDisplay(true, async () => { throw new Error("reload"); });
  await assert.rejects(loadMarketCacheForDisplay(false, async () => { throw new Error("cold"); }), /cold/);
});

test("display mode is opt-in and keeps dated-price validation and strict default reads", () => {
  const source = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
  const reader = source.slice(source.indexOf("async function getLiveQuotes("), source.indexOf("async function datedStocksWithCurrentMarks("));
  assert.match(reader, /displayOnly = false/);
  assert.match(reader, /else await loadPersistedLiveQuotes\(\)/);
  assert.match(reader, /isCompletedMarketQuote\(cached, s\)/);
  assert.match(reader, /retainDailyQuoteProvenance\(cached\)/);
  assert.match(source, /getLiveQuotes\(liveSymbols, true\)/);
  assert.match(source, /getLiveQuotes\(symbols, true\)/);
  const scheduler = source.slice(source.indexOf("startEndOfDayScheduler(async () =>"));
  assert.match(scheduler, /loadPersistedLiveQuotes\(\)/);
});

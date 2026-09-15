import assert from "node:assert/strict";
import test from "node:test";
import { fetchAmfiCurrentNavs, setAmfiNavPersistence } from "./mf-data";
import { shouldRunNavRefresh, shouldRunQuoteRefresh } from "./eod-market-refresh";

test("NAV publication continues after same-day quote completion, with bounded retries", () => {
  const now = new Date("2026-09-15T17:00:00Z");
  const state = { lastAttemptAt: "2026-09-15T16:25:00Z", completedDate: "2026-09-15" };
  assert.equal(shouldRunQuoteRefresh(now, "2026-09-15", false, state), false);
  assert.equal(shouldRunNavRefresh(now, state), true);
  assert.equal(shouldRunNavRefresh(now, { lastAttemptAt: "2026-09-15T16:59:00Z" }), false);
  assert.equal(shouldRunNavRefresh(now, {
    lastAttemptAt: state.lastAttemptAt,
    worker: { status: "in_progress", heartbeatAt: now.toISOString() },
  }), false);
  assert.equal(shouldRunNavRefresh(new Date("2026-09-15T20:00:00Z"), state), true,
    "Allow publications after midnight IST");
});

test("partial publication is replaced by a later feed; warm readers reload saved NAVs without provider requests", async () => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let clock = Date.parse("2026-09-15T17:00:00Z");
  Date.now = () => clock;
  let reads = 0;
  let providerCalls = 0;
  let failedRead = false;
  let saved: any = {
    "100033": { nav: 947.88, date: "11-Sep-2026", schemeName: "Fund Regular Growth", isinGrowth: "INF209K01165", isinDiv: null },
  };
  setAmfiNavPersistence({
    load: async () => { reads++; if (failedRead) throw new Error("Test read failure"); return saved; },
    save: async data => { saved = data; },
  });
  let feed = "100033;INF209K01165;-;Fund Regular Growth;947.88;11-Sep-2026\n100034;INF000000001;-;Another Fund;100;15-Sep-2026\n100035;INF000000002;-;Inactive Fund;50;02-Jul-2018";
  globalThis.fetch = (async () => { providerCalls++; return new Response(feed); }) as typeof fetch;
  try {
    assert.equal((await fetchAmfiCurrentNavs()).get("100033")?.nav, 947.88);
    assert.equal(providerCalls, 0, "Page reads must not fetch AMFI");
    const partial = await fetchAmfiCurrentNavs({ forceRefresh: true });
    assert.equal(partial.get("100033")?.date, "11-Sep-2026");
    feed = feed.replace("947.88;11-Sep-2026", "924.28;15-Sep-2026");
    const later = await fetchAmfiCurrentNavs({ forceRefresh: true });
    assert.equal(later.get("100033")?.nav, 924.28);
    assert.equal(saved["100033"].date, "15-Sep-2026");
    assert.equal(later.get("100035")?.date, "02-Jul-2018", "Do not redate inactive schemes");

    // Simulate a newer snapshot saved by another running instance.
    saved = { ...saved, "100033": { ...saved["100033"], nav: 930, date: "16-Sep-2026" } };
    const callsBeforeRead = providerCalls;
    clock += 30_001;
    const beforeReads = reads;
    const results = await Promise.all(Array.from({ length: 20 }, () => fetchAmfiCurrentNavs()));
    assert.equal(reads, beforeReads + 1, "Concurrent reads must share one persisted-cache load");
    for (const result of results) assert.equal(result.get("100033")?.nav, 930);
    assert.equal(providerCalls, callsBeforeRead);

    failedRead = true;
    clock += 30_001;
    assert.equal((await fetchAmfiCurrentNavs()).get("100033")?.nav, 930);
    assert.equal((await fetchAmfiCurrentNavs()).get("100033")?.date, "16-Sep-2026");
    const failedReadCount = reads;
    await fetchAmfiCurrentNavs();
    assert.equal(reads, failedReadCount, "Failed reads are cooldown-bounded");

    feed = "<html>Feed unavailable</html>";
    await assert.rejects(fetchAmfiCurrentNavs({ forceRefresh: true }), /no usable NAVs/);
    assert.equal((await fetchAmfiCurrentNavs()).get("100033")?.nav, 930);
  } finally {
    Date.now = originalNow;
    globalThis.fetch = originalFetch;
  }
});
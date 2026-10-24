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

test("cold display reads have a bounded wait and share one load, without fabricating NAVs", async () => {
  const originalNow = Date.now;
  Date.now = () => Date.parse("2026-09-14T17:00:00Z");
  let reads = 0;
  let release!: (data: any) => void;
  const pending = new Promise<any>(resolve => { release = resolve; });
  setAmfiNavPersistence({
    load: () => { reads++; return pending; },
    save: async () => {},
  });
  try {
    const started = performance.now();
    const snapshots = await Promise.all(Array.from({ length: 10 }, () =>
      fetchAmfiCurrentNavs({ allowCached: true })));
    assert.ok(performance.now() - started < 2500, "A stalled cache load must not block pages for 15 seconds");
    assert.equal(reads, 1);
    assert.ok(snapshots.every(snapshot => snapshot.size === 0), "Without a real snapshot, use statement fallback, not guessed NAVs");
    const strict = fetchAmfiCurrentNavs();
    release({ "100033": { nav: 947.88, date: "11-Sep-2026", schemeName: "Fund Regular Growth" } });
    assert.equal((await strict).get("100033")?.date, "11-Sep-2026");
    assert.equal((await fetchAmfiCurrentNavs({ allowCached: true })).get("100033")?.nav, 947.88);
  } finally {
    release(null);
    Date.now = originalNow;
  }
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

test("warm display reads do not wait for a stalled reload; strict readers await it and dates stay authoritative", async () => {
  const originalNow = Date.now;
  const originalFetch = globalThis.fetch;
  let clock = Date.parse("2026-10-14T01:00:00Z");
  Date.now = () => clock;
  let reads = 0;
  let providerCalls = 0;
  let release!: (data: any) => void;
  const pending = new Promise<any>(resolve => { release = resolve; });
  setAmfiNavPersistence({
    load: () => { reads++; return pending; },
    save: async () => {},
  });
  globalThis.fetch = (async () => { providerCalls++; throw new Error("Page reads must not contact providers"); }) as typeof fetch;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const snapshots = await Promise.race([
      Promise.all(Array.from({ length: 40 }, () => fetchAmfiCurrentNavs({ allowCached: true }))),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Warm pages blocked on cache reload")), 250); }),
    ]);
    assert.equal(reads, 1);
    for (const snapshot of snapshots) {
      assert.equal(snapshot.get("100033")?.nav, 930);
      assert.equal(snapshot.get("100033")?.date, "16-Sep-2026", "Never label the saved NAV as today's value");
    }
    let strictResolved = false;
    const strict = fetchAmfiCurrentNavs().then(data => { strictResolved = true; return data; });
    await Promise.resolve();
    assert.equal(strictResolved, false);
    release({ "100033": { nav: 940, date: "13-Oct-2026", schemeName: "Fund Regular Growth" } });
    assert.equal((await strict).get("100033")?.nav, 940);
    assert.equal((await fetchAmfiCurrentNavs({ allowCached: true })).get("100033")?.date, "13-Oct-2026");

    clock += 30_001;
    setAmfiNavPersistence({ load: async () => { throw new Error("Test stalled-cache recovery"); }, save: async () => {} });
    const retained = await fetchAmfiCurrentNavs({ allowCached: true });
    await fetchAmfiCurrentNavs();
    assert.equal(retained.get("100033")?.nav, 940);
    assert.equal(retained.get("100033")?.date, "13-Oct-2026");
    assert.equal(providerCalls, 0);
  } finally {
    if (timer) clearTimeout(timer);
    release(null);
    Date.now = originalNow;
    globalThis.fetch = originalFetch;
  }
});

test("scheduled refresh repairs an already persisted future NAV using dated AMFI history, not page requests", async () => {
  const originalNow = Date.now;
  const originalFetch = globalThis.fetch;
  Date.now = () => Date.parse("2026-10-24T09:00:00Z");
  let saved: any = {
    "140086": { nav: 1000, date: "25-Oct-2026", schemeName: "Liquid BeES",
      isinGrowth: "INF732E01037", isinDiv: null },
  };
  let historyRequests = 0;
  let providerCalls = 0;
  setAmfiNavPersistence({ load: async () => saved, save: async value => { saved = value; } });
  globalThis.fetch = (async (url: any) => {
    providerCalls++;
    if (String(url).includes("DownloadNAVHistoryReport_Po.aspx")) {
      historyRequests++;
      return { ok: true, text: async () =>
        "140086;Liquid BeES;Direct Plan;;INF732E01037;;1000.0000;23-Oct-2026\n" };
    }
    if (String(url).includes("NAVAll.txt")) return { ok: true, text: async () =>
      "140086;INF732E01037;;Liquid BeES;1000;25-Oct-2026\n" };
    return { ok: true, text: async () => "" };
  }) as typeof fetch;
  try {
    const refreshed = await fetchAmfiCurrentNavs({ forceRefresh: true });
    assert.equal(historyRequests, 1);
    assert.equal(refreshed.get("140086")?.date, "23-Oct-2026");
    assert.equal(saved["140086"].date, "23-Oct-2026");
    assert.equal(saved["140086"].nav, 1000);
    const callsBeforeRead = providerCalls;
    const displayed = await fetchAmfiCurrentNavs({ allowCached: true });
    assert.equal(displayed.get("140086")?.date, "23-Oct-2026");
    assert.equal(providerCalls, callsBeforeRead, "Dashboard reads remain provider-free");
  } finally {
    Date.now = originalNow;
    globalThis.fetch = originalFetch;
  }
});
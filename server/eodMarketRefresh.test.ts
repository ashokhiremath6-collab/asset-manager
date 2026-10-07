import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import { getMarketClock, shouldRunEndOfDayRefresh, shouldRunQuoteRefresh } from "./eod-market-refresh";
import { retainDailyQuoteProvenance } from "./daily-quote";

test("end-of-day market refresh waits until 4:15 PM IST", () => {
  const justBefore = new Date("2026-08-24T10:44:00.000Z");
  const atCutoff = new Date("2026-08-24T10:45:00.000Z");

  assert.equal(shouldRunEndOfDayRefresh(justBefore, "2026-08-21"), false);
  assert.equal(shouldRunEndOfDayRefresh(atCutoff, "2026-08-21"), true);
  assert.equal(getMarketClock(atCutoff).dateKey, "2026-08-24");
});

test("end-of-day market refresh runs at most once per business day", () => {
  const afterCutoff = new Date("2026-08-24T12:00:00.000Z");
  assert.equal(shouldRunEndOfDayRefresh(afterCutoff, "2026-08-24"), false);
  assert.equal(shouldRunEndOfDayRefresh(afterCutoff, "2026-08-21"), true);
});

test("end-of-day market refresh does not run on weekends", () => {
  const saturdayAfterCutoff = new Date("2026-08-22T12:00:00.000Z");
  const sundayAfterCutoff = new Date("2026-08-23T12:00:00.000Z");

  assert.equal(shouldRunEndOfDayRefresh(saturdayAfterCutoff, "2026-08-21"), false);
  assert.equal(shouldRunEndOfDayRefresh(sundayAfterCutoff, "2026-08-21"), false);
});

test("a quote-resolver upgrade can refresh missing symbols on a weekend", () => {
  const sunday = new Date("2026-09-06T06:30:00.000Z");
  assert.equal(shouldRunQuoteRefresh(sunday, "2026-09-05", false), false);
  assert.equal(shouldRunQuoteRefresh(sunday, null, true), true);
});

test("persisted quotes retain provider provenance", () => {
  assert.deepEqual(retainDailyQuoteProvenance({
    price: 385,
    currency: "INR",
    source: "screener",
    observedAt: "2026-09-02T10:45:00.000Z",
  }), {
    price: 385,
    currency: "INR",
    source: "screener",
    observedAt: "2026-09-02T10:45:00.000Z",
  });
});

test("active refresh lease suppresses duplicate work", () => {
  const now = new Date("2026-09-15T15:10:00.000Z");
  assert.equal(shouldRunQuoteRefresh(now, null, true, {
    completedDate: null,
    lastAttemptAt: "2026-09-15T15:00:00.000Z",
    worker: {
      status: "in_progress",
      heartbeatAt: "2026-09-15T15:09:59.000Z",
    },
  }), false);
});

test("an abandoned refresh remains cooldown-bounded", () => {
  const now = new Date("2026-09-15T15:10:00.000Z");
  assert.equal(shouldRunQuoteRefresh(now, null, true, {
    completedDate: null,
    lastAttemptAt: "2026-09-15T15:00:00.000Z",
    worker: {
      status: "in_progress",
      heartbeatAt: "2026-09-15T14:00:00.000Z",
    },
  }), false);
  assert.equal(shouldRunQuoteRefresh(new Date("2026-09-15T15:16:00.000Z"), null, true, {
    completedDate: null,
    lastAttemptAt: "2026-09-15T15:00:00.000Z",
    worker: {
      status: "in_progress",
      heartbeatAt: "2026-09-15T14:00:00.000Z",
    },
  }), true);
});

test("normal holdings endpoints do not call external market-data providers", () => {
  const source = fs.readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
  const between = (start: string, end: string) => {
    const startAt = source.indexOf(start);
    const endAt = source.indexOf(end, startAt + start.length);
    assert.ok(startAt >= 0 && endAt > startAt, `Could not find route block: ${start}`);
    return source.slice(startAt, endAt);
  };

  const performanceRoute = between(
    'app.get("/api/snapshots/:id/performance"',
    'app.get("/api/snapshots/:id/classification"',
  );
  const classificationRoute = between(
    'app.get("/api/snapshots/:id/classification"',
    'app.patch("/api/holdings/:id"',
  );
  const pageQuoteReader = between(
    "async function getLiveQuotes",
    "async function getClosingExchangeRate",
  );
  const scheduledRefresh = between(
    "startEndOfDayScheduler(async () =>",
    "return httpServer",
  );
  const quoteCollector = between(
    "async function fetchClosingQuotes",
    "async function refreshClosingQuoteSnapshot",
  );
  const quoteSnapshotRefresh = between(
    "async function collectClosingQuoteSymbols",
    "async function saveClosingQuoteSnapshot",
  );

  for (const block of [performanceRoute, classificationRoute, pageQuoteReader]) {
    assert.doesNotMatch(block, /yahooFinanceRoutes|resolveYahooTicker|getMultipleStockMetrics|getMultipleStockProfiles|calculateMfPerformance|fetchGrowwFundDetails/);
  }
  assert.ok(
    performanceRoute.indexOf("assertRecordBelongsToTenant") < performanceRoute.indexOf("snapPerfCache.get"),
    "Snapshot ownership must be checked before returning cached performance",
  );
  assert.ok(
    scheduledRefresh.indexOf("saveClosingQuoteSnapshot(marketDate, false, false, true, false, refreshContext)")
      < scheduledRefresh.indexOf("refreshClosingQuoteSnapshot(refreshContext)"),
    "The durable daily attempt must be claimed before contacting providers",
  );
  assert.match(
    scheduledRefresh,
    /saveClosingQuoteSnapshot\(marketDate,\s*false,\s*false,\s*true,\s*false,\s*refreshContext\)/,
    "An interrupted resolver upgrade must remain pending for the next instance",
  );
  assert.ok(
    scheduledRefresh.indexOf("saveClosingQuoteSnapshot(marketDate, quotesComplete, false, false, false, refreshContext)")
      < scheduledRefresh.indexOf("await navWork", scheduledRefresh.indexOf("let quoteResult:")),
    "Fetched closing quotes must be persisted without waiting for NAV completion",
  );
  const navOnlyBranch = scheduledRefresh.slice(
    scheduledRefresh.indexOf("if (!lockedQuoteRefreshDue)"),
    scheduledRefresh.indexOf("let quoteResult:"),
  );
  assert.match(navOnlyBranch, /await navWork/);
  assert.match(navOnlyBranch, /saveClosingQuoteSnapshot/);
  assert.doesNotMatch(navOnlyBranch, /refreshClosingQuoteSnapshot|discoverAndPersistUnresolvedIndianSecurities/);
  assert.ok(
    scheduledRefresh.indexOf("refreshClosingQuoteSnapshot(refreshContext)")
      < scheduledRefresh.indexOf("discoverAndPersistUnresolvedIndianSecurities()"),
    "Known approved holdings must be priced before slower unresolved-name discovery",
  );
  assert.match(scheduledRefresh, /quoteResult\.ok/);
  assert.match(scheduledRefresh, /tryAcquireRefreshLease\(ownerToken, now\)/);
  assert.match(scheduledRefresh, /MARKET_REFRESH_OVERALL_BUDGET_MS/);
  assert.match(scheduledRefresh, /heartbeatRefreshLease\(refreshContext\)/);
  assert.match(scheduledRefresh, /releaseRefreshLease\(ownerToken\)/);
  assert.doesNotMatch(scheduledRefresh, /pool\.connect|pg_try_advisory_lock/);
  assert.ok(
    quoteCollector.indexOf("const screenerPromise = runScreenerRefinement()")
      < quoteCollector.indexOf("yahooFinanceRoutes.quote"),
    "Indian Screener fallback must start before potentially stalled Yahoo batches",
  );
  assert.match(quoteCollector, /const batchSize = 10/);
  assert.match(quoteCollector, /Promise\.all\(yahooBatches\.map/);
  assert.match(quoteCollector, /withProviderTimeout\(\s*yahooFinanceRoutes\.quote/);
  assert.match(quoteCollector, /normalizeYahooCurrency\(price, q\.currency\)/);
  assert.match(source, /isUnverifiedLegacyLondonGbp/);
  assert.match(source, /LIVE_QUOTE_RESOLVER_VERSION = 19/);
  assert.match(source, /verifiedQuoteUnitSymbols/);
  assert.match(quoteCollector, /const missingYahooSymbols = latestQuoteSymbols\.filter/);
  assert.match(quoteCollector, /yahooFinanceRoutes\.quote\(symbol/);
  assert.match(quoteCollector, /Yahoo individual quote failed/);
  assert.match(quoteCollector, /SCREENER_REFINEMENT_BUDGET_MS\s*=\s*60_000/);
  assert.match(quoteCollector, /forceRefresh:\s*true/);
  assert.match(quoteCollector, /withProviderTimeout\(\s*getScreenerData/);
  assert.match(quoteCollector, /shouldReplaceQuote\(prices\[symbol\], candidate, symbol\)/);
  assert.match(
    source,
    /refreshDeadline:\s*(?:activeRefreshDeadline|refreshDeadline|runDeadline|context\.deadline)/,
    "Quote fallback must receive the immutable per-run deadline",
  );
  assert.match(quoteCollector, /Math\.min\(4_000,\s*refinementDeadline - Date\.now\(\)\)/);
  assert.match(quoteCollector, /const missingIndianSymbols = indianSymbols\.filter\(needsFallback\)/);
  assert.match(quoteCollector, /missingIndianSymbols\.slice\(i, i \+ 6\)/);
  assert.match(quoteCollector, /fetchScreenerQuote\(symbol,\s*1\)/);
  assert.match(quoteCollector, /fetchScreenerQuote\(symbol,\s*2\)/);
  assert.ok(
    quoteCollector.indexOf("missingIndianSymbols.slice")
      < quoteCollector.indexOf("refinementSymbols.slice"),
    "Missing Indian quotes must be filled before optional Screener refinement",
  );
  assert.match(quoteSnapshotRefresh, /loadCurrentPortfolioHoldingsAcrossOwners\(portfolio\)/);
  assert.doesNotMatch(quoteSnapshotRefresh, /getHoldingsBySnapshot/);
  assert.doesNotMatch(pageQuoteReader, /getScreenerData|searchScreenerSlug/);
});
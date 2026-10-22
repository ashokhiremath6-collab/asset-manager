import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { selectCompletedMarketClose } from "./completed-market-close";
import { isCompletedMarketQuote, isQuoteCurrent, retainDailyQuoteProvenance, shouldReplaceQuote, type DailyQuote } from "./daily-quote";
import { shouldRunQuoteRefresh } from "./eod-market-refresh";
import { requiresCompletedClose } from "./daily-quote";
import { orderRefreshSymbols } from "./market-data-refresh";

const open = new Date("2026-10-07T18:00:00Z");
const chart = {
  meta: { currency: "USD" },
  quotes: [
    { date: new Date("2026-10-06T13:30:00Z"), close: 200 },
    { date: new Date("2026-10-07T13:30:00Z"), close: 215 },
  ],
};
const prior = selectCompletedMarketClose("AAPL", chart, open)!;

test("US open-session daily candle cannot change the previous completed close", () => {
  assert.equal(prior.price, 200);
  assert.equal(prior.priceBasis, "completed-close");
  assert.equal(isQuoteCurrent(prior, "AAPL", open), true);
  const higherIntraday = { ...chart, quotes: [chart.quotes[0], { ...chart.quotes[1], close: 250 }] };
  assert.deepEqual(selectCompletedMarketClose("AAPL", higherIntraday, open), prior);
});
test("US new daily close becomes eligible only after the exchange-local safety cutoff", () => {
  assert.equal(selectCompletedMarketClose("AAPL", chart, new Date("2026-10-07T21:14:59Z"))?.price, 200);
  assert.equal(selectCompletedMarketClose("AAPL", chart, new Date("2026-10-07T21:15:00Z"))?.price, 215);
});
test("winter US daylight-saving offset is respected", () => {
  const winter = { meta: { currency: "USD" }, quotes: [
    { date: "2026-12-07T14:30:00Z", close: 200 }, { date: "2026-12-08T14:30:00Z", close: 210 },
  ] };
  assert.equal(selectCompletedMarketClose("AAPL", winter, new Date("2026-12-08T22:14:00Z"))?.price, 200);
  assert.equal(selectCompletedMarketClose("AAPL", winter, new Date("2026-12-08T22:15:00Z"))?.price, 210);
});
test("Singapore has its own close cutoff, not the US or Indian cutoff", () => {
  const sg = { meta: { currency: "SGD" }, quotes: [
    { date: "2026-10-06T01:00:00Z", close: 30 }, { date: "2026-10-07T01:00:00Z", close: 31 },
  ] };
  assert.equal(selectCompletedMarketClose("D05.SI", sg, new Date("2026-10-07T09:29:00Z"))?.price, 30);
  assert.equal(selectCompletedMarketClose("D05.SI", sg, new Date("2026-10-07T09:30:00Z"))?.price, 31);
});
test("London, Hong Kong and weekend closes follow their local dates", () => {
  const hk = { meta: { currency: "HKD" }, quotes: [
    { date: "2026-10-06T01:30:00Z", close: 10 }, { date: "2026-10-07T01:30:00Z", close: 11 },
  ] };
  assert.equal(selectCompletedMarketClose("0700.HK", hk, new Date("2026-10-07T08:14:00Z"))?.price, 10);
  assert.equal(selectCompletedMarketClose("0700.HK", hk, new Date("2026-10-07T08:15:00Z"))?.price, 11);
  const london = { meta: { currency: "GBP" }, quotes: [
    { date: "2026-10-06T07:00:00Z", close: 10 }, { date: "2026-10-07T07:00:00Z", close: 11 },
  ] };
  assert.equal(selectCompletedMarketClose("TEST.L", london, new Date("2026-10-07T15:44:00Z"))?.price, 10);
  assert.equal(selectCompletedMarketClose("TEST.L", london, new Date("2026-10-07T15:45:00Z"))?.price, 11);
  assert.equal(selectCompletedMarketClose("AAPL", chart, new Date("2026-10-10T18:00:00Z"))?.price, 215);
});
test("exchange holidays preserve the actual previous close without inventing today's mark", () => {
  const holiday = { ...chart, quotes: [chart.quotes[0]] };
  const selected = selectCompletedMarketClose("AAPL", holiday, new Date("2026-10-07T22:00:00Z"))!;
  assert.equal(selected.price, 200);
  assert.equal(selected.observedAt, "2026-10-06T13:30:00.000Z");
  assert.equal(isQuoteCurrent(selected, "AAPL", new Date("2026-10-07T22:00:00Z")), false);
});
test("invalid, undated, future, zero and non-finite candles fail closed", () => {
  const invalid = { meta: { currency: "USD" }, quotes: [
    { date: "invalid", close: 1 }, { date: "2026-10-08T13:30:00Z", close: 1 },
    { date: "2026-10-06T13:30:00Z", close: 0 }, { date: "2026-10-06T13:30:00Z", close: NaN },
  ] };
  assert.equal(selectCompletedMarketClose("AAPL", invalid, open), undefined);
  assert.equal(selectCompletedMarketClose("AAPL", { quotes: chart.quotes }, open), undefined);
  assert.equal(selectCompletedMarketClose("AAPL", {}, open), undefined);
});
test("unsorted chart data uses latest eligible close, not array order or adjusted close", () => {
  const sorted = { ...chart, quotes: [chart.quotes[1], { ...chart.quotes[0], adjclose: 999 }] };
  assert.equal(selectCompletedMarketClose("AAPL", sorted, open)?.price, 200);
});
test("London pence are normalized once while preserving completed-close provenance", () => {
  const london = { meta: { currency: "GBp" }, quotes: [{ date: "2026-10-06T07:00:00Z", close: 1234 }] };
  const selected = selectCompletedMarketClose("TEST.L", london, open)!;
  assert.equal(selected.price, 12.34);
  assert.equal(selected.currency, "GBP");
  assert.deepEqual(retainDailyQuoteProvenance(selected), selected);
});
test("legacy intraday cached prices are rejected even if recent or from a prior day", () => {
  const legacy: DailyQuote = { price: 215, currency: "USD", source: "yahoo", observedAt: "2026-10-07T17:00:00Z" };
  assert.equal(isCompletedMarketQuote(legacy, "AAPL", open), false);
  assert.equal(isQuoteCurrent(legacy, "AAPL", open), false);
  assert.equal(isCompletedMarketQuote({ ...legacy, observedAt: "2026-10-06T17:00:00Z" }, "AAPL", open), false);
  assert.equal(shouldReplaceQuote(legacy, prior, "AAPL"), true);
  assert.equal(shouldReplaceQuote(prior, legacy, "AAPL"), false);
});
test("completed-close marker alone cannot make an open-session candle eligible", () => {
  assert.equal(isCompletedMarketQuote({ ...prior, observedAt: chart.quotes[1].date.toISOString() }, "AAPL", open), false);
});
test("Indian stocks and FX also require completed-close evidence", () => {
  const indian: DailyQuote = { price: 100, currency: "INR", observedAt: "2026-10-07T10:00:00Z", priceBasis: "completed-close" };
  assert.equal(isQuoteCurrent(indian, "TEST.NS", open), true);
  assert.equal(shouldReplaceQuote(undefined, indian, "TEST.NS"), true);
  assert.equal(isQuoteCurrent({ ...indian, priceBasis: undefined }, "TEST.NS", open), false);
  assert.equal(isQuoteCurrent(indian, "USDINR=X", open), false);
  assert.equal(isQuoteCurrent({ ...indian, observedAt: "2026-10-05T23:00:00Z" }, "USDINR=X", open), true);
});

test("Indian intraday candles cannot move the previous close before the safety cutoff", () => {
  const now = new Date("2026-10-22T05:30:00Z");
  const chart = { meta: { currency: "INR" }, quotes: [
    { date: "2026-10-21T03:45:00Z", close: 690 },
    { date: "2026-10-22T03:45:00Z", close: 678 },
  ] };
  const prior = selectCompletedMarketClose("ASTEC.NS", chart, now)!;
  assert.equal(prior.price, 690);
  chart.quotes[1].close = 710;
  assert.deepEqual(selectCompletedMarketClose("ASTEC.NS", chart, now), prior);
  assert.equal(selectCompletedMarketClose("ASTEC.NS", chart, new Date("2026-10-22T10:44:59Z"))?.price, 690);
  assert.equal(selectCompletedMarketClose("ASTEC.NS", chart, new Date("2026-10-22T10:45:00Z"))?.price, 710);
});

test("FX uses the preceding London-dated candle, never a live candle misdated by UTC", () => {
  const now = new Date("2026-10-22T05:30:00Z");
  const chart = { meta: { currency: "INR" }, quotes: [
    { date: "2026-10-20T23:00:00Z", close: 94.71 },
    { date: "2026-10-21T23:00:00Z", close: 94.33 },
    { date: "2026-10-22T05:29:00Z", close: 94.57 },
  ] };
  const prior = selectCompletedMarketClose("USDINR=X", chart, now)!;
  assert.equal(prior.price, 94.71);
  chart.quotes[1].close = 99;
  chart.quotes[2].close = 100;
  assert.deepEqual(selectCompletedMarketClose("USDINR=X", chart, now), prior);
  assert.equal(isCompletedMarketQuote({ ...prior, observedAt: "2026-10-21T23:00:00Z" }, "USDINR=X", now), false);
  assert.equal(selectCompletedMarketClose("USDINR=X", chart, new Date("2026-10-22T23:14:59Z"))?.price, 94.71);
  chart.quotes.pop();
  assert.equal(selectCompletedMarketClose("USDINR=X", chart, new Date("2026-10-22T23:15:00Z"))?.price, 99);
});
test("foreign close can trigger refresh after the Indian date is already complete, bounded by cooldown", () => {
  const now = new Date("2026-10-07T22:00:00Z");
  const state = { completedDate: "2026-10-07", lastAttemptAt: null, quotesCurrent: false };
  assert.equal(shouldRunQuoteRefresh(now, "2026-10-07", false, state), true);
  assert.equal(shouldRunQuoteRefresh(now, "2026-10-07", false, { ...state, lastAttemptAt: "2026-10-07T21:50:00Z" }), false);
  assert.equal(shouldRunQuoteRefresh(now, "2026-10-07", false, { ...state, quotesCurrent: true }), false);
});
test("provider and consumer wiring reject intraday data without adding page-load provider calls", () => {
  const routes = fs.readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
  const collector = routes.slice(routes.indexOf("export async function fetchClosingQuotes("), routes.indexOf("async function collectClosingQuoteSymbols"));
  assert.match(collector, /if \(q\?\.symbol && requiresCompletedClose\(q\.symbol\)\) continue/);
  assert.match(collector, /selectCompletedMarketClose\(symbol, chart, now\)/);
  assert.match(collector, /Math\.min\(4, foreignSymbols\.length\)/);
  const reader = routes.slice(routes.indexOf("async function getLiveQuotes("), routes.indexOf("async function priceEquityLines"));
  assert.match(reader, /isCompletedMarketQuote\(cached, s\)/);
  assert.doesNotMatch(reader, /yahooFinance|fetchClosingQuotes/);
});

test("actual collector persists a completed candle and never requests a latest-trade quote for LRS", async () => {
  const routes = fs.readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
  const collector = routes.slice(routes.indexOf("export async function fetchClosingQuotes("),
    routes.indexOf("async function collectClosingQuoteSymbols(")).replace("export async", "async");
  let latestRequests = 0;
  let chartRequests = 0;
  let failChart = false;
  const saved: Record<string, DailyQuote> = {};
  const sandbox = {
    setTimeout, clearTimeout, console: { warn() {}, error() {} },
    requiresCompletedClose, isQuoteCurrent, retainDailyQuoteProvenance, orderRefreshSymbols,
    quoteAttemptedAtBySymbol: {}, screenerRefinementCursor: 0,
    selectCompletedMarketClose: (symbol: string, data: unknown) => selectCompletedMarketClose(symbol, data, open),
    yahooFinanceRoutes: {
      quote: async () => { latestRequests++; throw new Error("must not request latest quotes"); },
      chart: async (symbol: string, options: { interval: string }) => {
        assert.equal(symbol, "AAPL");
        assert.equal(options.interval, "1d");
        chartRequests++;
        if (failChart) throw new Error("unavailable");
        return chart;
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(ts.transpileModule(collector, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, sandbox);
  const collect = (sandbox as typeof sandbox & {
    fetchClosingQuotes: (symbols: string[], options: unknown) => Promise<Record<string, DailyQuote>>;
  }).fetchClosingQuotes;
  const options = {
    cachedQuotes: new Map([["AAPL", { price: 250, currency: "USD", observedAt: "2026-10-07T17:00:00Z" }]]),
    refreshDeadline: Date.now() + 10_000,
    onProgress: (batch: Record<string, DailyQuote>) => Object.assign(saved, batch),
  };
  const result = await collect(["AAPL"], options);
  assert.equal(result.AAPL.price, 200);
  assert.deepEqual(saved.AAPL, prior);
  assert.equal(latestRequests, 0);
  assert.equal(chartRequests, 1);
  failChart = true;
  const unavailable = await collect(["AAPL"], options);
  assert.equal(unavailable.AAPL, undefined, "chart failure must not restore an intraday cached price");
  assert.equal(latestRequests, 0);
});

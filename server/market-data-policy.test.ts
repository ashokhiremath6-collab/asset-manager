import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { expectedQuoteDate, isQuoteCurrent, quoteDate, screenerClosingDate, shouldReplaceQuote } from "./daily-quote";
import { shouldRunQuoteRefresh } from "./eod-market-refresh";
import { valueEquityLine } from "./equity-line-valuation";
import { DashboardResponseCache } from "./dashboard-response-cache";

const now = new Date("2026-09-15T14:30:00Z");
const quote = { price: 674, currency: "INR", source: "screener" as const, observedAt: "2026-09-15T10:00:00Z" };
const holding = { id: "astec", bucket: "PROMOTER", name: "Astec Lifesciences Ltd.", quantity: 290802,
  marketPrice: 552.35, currentValue: 160624480, purchaseValue: 39701900, irrPct: 32.16 };

test("missed and failed daily attempts retry after a durable cooldown, including next-day catchup", () => {
  const state = { completedDate: "2026-09-07", lastAttemptAt: "2026-09-15T14:20:00Z" };
  assert.equal(shouldRunQuoteRefresh(now, "2026-09-15", false, state), false);
  assert.equal(shouldRunQuoteRefresh(new Date("2026-09-15T14:35:00Z"), "2026-09-15", false, state), true);
  assert.equal(shouldRunQuoteRefresh(new Date("2026-09-16T02:00:00Z"), "2026-09-15", false, state), true);
  assert.equal(shouldRunQuoteRefresh(now, "2026-09-15", false, { ...state, completedDate: "2026-09-15", lastAttemptAt: null }), false);
  assert.equal(shouldRunQuoteRefresh(now, "2026-09-15", true, state), false, "resolver retries must also be bounded");
});
test("freshness uses market dates and weekend rollbacks, not the attempt timestamp", () => {
  assert.equal(expectedQuoteDate("ASTEC.NS", now), "2026-09-15");
  assert.equal(expectedQuoteDate("ASTEC.NS", new Date("2026-09-14T08:00:00Z")), "2026-09-11");
  assert.equal(expectedQuoteDate("ASTEC.NS", new Date("2026-09-13T14:30:00Z")), "2026-09-11");
  assert.equal(expectedQuoteDate("AAPL", now), "2026-09-14");
  assert.equal(isQuoteCurrent(quote, "ASTEC.NS", now), true);
  assert.equal(isQuoteCurrent({ ...quote, observedAt: "2026-09-07T09:59:59Z" }, "ASTEC.NS", now), false);
  assert.equal(isQuoteCurrent({ ...quote, observedAt: undefined }, "ASTEC.NS", now), false);
  assert.equal(isQuoteCurrent({ ...quote, observedAt: "2026-09-16T10:00:00Z" }, "ASTEC.NS", now), false);
});
test("Screener must supply an explicit close date; fetching an undated page never makes it fresh", () => {
  assert.equal(screenerClosingDate("<span>15 Sep</span> - close price", now), quote.observedAt.replace("Z", ".000Z"));
  assert.equal(screenerClosingDate("Current price ₹674", now), null);
  assert.equal(screenerClosingDate("7 Sep - close price", now), "2026-09-07T10:00:00.000Z");
  assert.equal(screenerClosingDate("31 Dec - close price", new Date("2026-01-02T12:00:00Z")), "2025-12-31T10:00:00.000Z");
  assert.equal(screenerClosingDate("31 Feb - close price", now), null);
});
test("Astec uses quantity times the dated market price without mutating source or reusing the old return", () => {
  const valued = valueEquityLine(holding, "ASTEC.NS", quote, now);
  assert.equal(valued.currentValue, 196000548);
  assert.equal(valued.marketPrice, 674);
  assert.equal(valued.asOfDate, "2026-09-15");
  assert.equal(valued.priceStatus, "current");
  assert.equal(valued.irrPct, null);
  assert.equal(holding.currentValue, 160624480);
  assert.equal(holding.marketPrice, 552.35);
});
test("older preferred-provider quotes cannot displace newer fallbacks, including cross-instance reloads", () => {
  const yahoo = { ...quote, source: "yahoo" as const };
  assert.equal(shouldReplaceQuote(yahoo, { ...quote, observedAt: "2026-09-07T10:00:00Z" }, "ASTEC.NS"), false);
  assert.equal(shouldReplaceQuote(yahoo, quote, "ASTEC.NS"), true);
  assert.equal(shouldReplaceQuote(quote, yahoo, "ASTEC.NS"), false);
  assert.equal(shouldReplaceQuote(undefined, { ...quote, observedAt: undefined }, "ASTEC.NS"), false);
});
test("corrections to quantity feed the same list and summary valuation, not the source quantity", () => {
  const corrected = { ...holding, quantity: 100 };
  const list = valueEquityLine(corrected, "ASTEC.NS", quote, now);
  const summary = valueEquityLine(corrected, "ASTEC.NS", quote, now);
  assert.equal(list.currentValue, 67400);
  assert.equal(summary.currentValue, list.currentValue);
});
test("old quotes are labelled old; missing, foreign, future or invalid quotes retain explicit statement fallback", () => {
  const old = valueEquityLine(holding, "ASTEC.NS", { ...quote, observedAt: "2026-09-07T10:00:00Z" }, now);
  assert.equal(old.priceStatus, "stale");
  for (const bad of [undefined, { ...quote, currency: "USD" }, { ...quote, price: NaN },
    { ...quote, observedAt: undefined }, { ...quote, observedAt: "2026-09-16T10:00:00Z" }]) {
    const row = valueEquityLine(holding, "ASTEC.NS", bad, now);
    assert.equal(row.priceStatus, "statement");
    assert.equal(row.currentValue, holding.currentValue);
  }
  assert.equal(valueEquityLine({ ...holding, asOfDate: "2026-09-16" }, "ASTEC.NS", quote, now).currentValue, holding.currentValue);
  assert.equal(valueEquityLine({ ...holding, bucket: "STF" }, "ASTEC.NS", quote, now).currentValue, holding.currentValue);
  assert.equal(valueEquityLine({ ...holding, quantity: 0 }, "ASTEC.NS", quote, now).currentValue, 0);
  assert.equal(quoteDate({ ...quote, observedAt: "invalid" }, "ASTEC.NS"), null);
});
test("a market refresh invalidates outstanding and stored dashboard responses", () => {
  const cache = new DashboardResponseCache<number>();
  const generation = cache.generation;
  cache.set("test", 1);
  cache.clear();
  cache.set("test", 2, Date.now(), generation);
  assert.equal(cache.get("test"), undefined);
});
test("list, Dashboard and Family Summary share the equity-line policy and refresh never writes holdings", () => {
  const routes = fs.readFileSync("server/routes.ts", "utf8");
  assert.match(routes, /family === "equity_line" \? priceEquityLines\(corrected\)/);
  assert.match(routes, /priceEquityLines\(correctedSets\[correctedSetIndex\+\+\]\)/);
  assert.match(routes, /overlayHoldingRead\(req, tenantId, "equity_line", rawPromoterHoldings\)/);
  const scheduler = routes.slice(routes.indexOf("startEndOfDayScheduler(async"));
  assert.doesNotMatch(scheduler, /updateEquityLineHolding/);
  assert.match(scheduler, /shouldReplaceQuote\(previous, quote, symbol\)/);
  assert.match(scheduler, /snapPerfCache\.clear\(\)/);
});
import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildValuationMark, summarizeValuations } from "../shared/valuation-mark";
import { ValuationCoverageNotice } from "../client/src/components/ValuationStatus";

// The server test runner uses classic JSX for client modules.
(globalThis as any).React = React;
const now = new Date("2026-09-15T17:00:00Z");
const mark = (source: "market-close" | "statement" | "manual", date: string | null) =>
  buildValuationMark({
    source, value: 100, currency: "INR", asOfDate: date,
    expectedDate: source === "market-close" ? "2026-09-15" : null,
  }, now);

test("undated statements do not subtract from the current market-price count", () => {
  const summary = summarizeValuations([
    mark("market-close", "2026-09-15"),
    mark("market-close", "2026-09-15"),
    mark("market-close", "2026-09-07"),
    mark("statement", null),
    mark("statement", null),
    mark("manual", null),
  ]);
  assert.equal(summary.marketCurrent, 2);
  assert.equal(summary.marketTotal, 3);
  assert.equal(summary.current, 2);
  assert.equal(summary.undated, 3);
  const html = renderToStaticMarkup(React.createElement(ValuationCoverageNotice, { coverage: summary }));
  assert.match(html, /2\/3 market\/NAV values up to date/);
  assert.match(html, /3 valuations need dates/);
  assert.doesNotMatch(html, /0\/6 current live/);
});

test("dated statement and manual valuations are normal recorded values, not price failures", () => {
  const summary = summarizeValuations([mark("statement", "2026-09-01"), mark("manual", "2026-09-01")]);
  const html = renderToStaticMarkup(React.createElement(ValuationCoverageNotice, { coverage: summary }));
  assert.match(html, /2 recorded valuations/);
  assert.doesNotMatch(html, /border-amber|older valuations|valuations need dates/);
  assert.match(html, /not daily market prices/);
  assert.equal(summary.complete, false, "Do not claim statement valuations are live");
});
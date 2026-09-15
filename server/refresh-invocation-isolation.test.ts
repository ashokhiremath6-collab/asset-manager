import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { isQuoteCurrent, shouldReplaceQuote } from "./daily-quote";
import { normalizeYahooCurrency, orderRefreshSymbols } from "./market-data-refresh";

const routes = fs.readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
const refreshSource = routes.slice(
  routes.indexOf("async function collectClosingQuoteSymbols("),
  routes.indexOf("type RefreshLeaseRecord ="),
);
const ownerSource = routes.slice(
  routes.indexOf("function refreshContextIsCurrent("),
  routes.indexOf("function refreshContextCaptureCurrentState("),
);

for (const stage of ["portfolio", "holdings"] as const) {
  test(`late ${stage} read cannot adopt a successor's refresh context`, async () => {
    let release!: (value: any) => void;
    let entered!: () => void;
    const suspended = new Promise(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { entered = resolve; });
    const old = {
      ownerToken: "old", deadline: Date.now() + 60_000,
      expectedSymbols: ["OLD"], quotes: new Map(),
    };
    const successor = {
      ownerToken: "new", deadline: Date.now() + 120_000,
      expectedSymbols: ["NEW"], quotes: new Map(),
    };
    const portfolios = [{ type: "DIRECT_EQUITY", currency: "INR", market: "India" }];
    const sandbox: any = {
      activeRefreshContext: old,
      expectedQuoteSymbols: ["NEW"],
      activeRefreshDeadline: successor.deadline,
      storage: {
        getPortfolios: () => {
          if (stage === "portfolio") { entered(); return suspended; }
          return Promise.resolve(portfolios);
        },
        getEquityLineHoldings: async () => [],
      },
      loadSecurityQuoteResolver: async () => ({}),
      withRefreshBudget: (operation: Promise<unknown>) => operation,
      mapMarketReads: (rows: any[], worker: (row: any) => Promise<unknown>) =>
        Promise.all(rows.map(worker)),
      loadCurrentPortfolioHoldingsAcrossOwners: () => { entered(); return suspended; },
      isLiveQuoteEligibleHolding: () => true,
      resolveDatabaseFirstQuoteSymbol: () => "LATE.NS",
    };
    vm.createContext(sandbox);
    vm.runInContext(ts.transpileModule(`${ownerSource}\n${refreshSource}`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText, sandbox);
    const pending = sandbox.collectClosingQuoteSymbols(old);
    await started;
    sandbox.activeRefreshContext = successor;
    old.deadline = Date.now() - 1;
    release(stage === "portfolio" ? portfolios : { holdings: [{ quantity: 1 }] });
    await assert.rejects(pending, /Refresh lease expired/);
    assert.deepEqual(sandbox.expectedQuoteSymbols, ["NEW"]);
    assert.deepEqual(successor.expectedSymbols, ["NEW"]);
    assert.equal(sandbox.activeRefreshDeadline, successor.deadline);
    assert.deepEqual(old.expectedSymbols, ["OLD"]);
  });
}

test("NAV starts independently of quote delays and uses fenced persistence", () => {
  const scheduler = routes.slice(routes.indexOf("startEndOfDayScheduler(async"));
  assert.ok(scheduler.indexOf("const navWork =") < scheduler.indexOf("let quoteResult:"));
  assert.match(scheduler, /persist: \(data\) => persistRefreshNavs\(data, refreshContext\)/);
  assert.doesNotMatch(scheduler, /navBudget < 60_000/);
  assert.doesNotMatch(routes, /context\?\.deadline \?\? activeRefreshDeadline/);
});

test("full-universe Yahoo failure reaches the stale tail and skips current cached prices", async () => {
  const collector = routes.slice(
    routes.indexOf("export async function fetchClosingQuotes("),
    routes.indexOf("async function collectClosingQuoteSymbols("),
  ).replace("export async", "async");
  const attempted: string[] = [];
  const persisted = new Map<string, any>();
  const observedAt = new Date().toISOString();
  const symbols = [...Array.from({ length: 125 }, (_, i) => `STOCK${i}.NS`), "ASTEC.NS"];
  const cachedQuotes = new Map(symbols.map((symbol, index) => [symbol, {
    price: 552.35, currency: "INR", source: "yahoo" as const,
    observedAt: index < 78 ? observedAt : "2026-09-07T09:59:59.000Z",
  }]));
  let yahooFailures = 0;
  const sandbox: any = {
    setTimeout, clearTimeout,
    console: { warn() {}, error() {} },
    isQuoteCurrent, shouldReplaceQuote, normalizeYahooCurrency, orderRefreshSymbols,
    quoteAttemptedAtBySymbol: {}, screenerRefinementCursor: 0,
    yahooFinanceRoutes: { quote: async () => {
      yahooFailures++;
      throw new Error("Yahoo unavailable");
    } },
    getScreenerData: async (ticker: string) => {
      attempted.push(`${ticker}.NS`);
      return { currentPrice: 674, quoteObservedAt: observedAt };
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(ts.transpileModule(collector, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, sandbox);
  const prices = await sandbox.fetchClosingQuotes(symbols, {
    cachedQuotes, refreshDeadline: Date.now() + 10_000,
    onProgress: async (batch: Record<string, any>) => {
      await new Promise(resolve => setTimeout(resolve, 2));
      for (const [symbol, quote] of Object.entries(batch)) persisted.set(symbol, quote);
    },
  });
  assert.ok(yahooFailures > 0);
  assert.equal(attempted.length, 48);
  assert.equal(attempted.some(symbol => Number(symbol.match(/\d+/)?.[0]) < 78), false);
  assert.equal(prices["ASTEC.NS"].source, "screener");
  assert.equal(persisted.get("ASTEC.NS").price, 674);
  assert.equal(persisted.size, 48);
});

test("known Astec price is saved without reading any portfolio data", async () => {
  const observedAt = new Date().toISOString();
  const context = {
    ownerToken: "known-feed", deadline: Date.now() + 60_000,
    expectedSymbols: ["ASTEC.NS"], quotes: new Map(),
    attemptedAtBySymbol: {}, screenerCursor: 0, verifiedQuoteUnitSymbols: new Set(),
  };
  let saved = false;
  const sandbox: any = {
    activeRefreshContext: context, isQuoteCurrent, shouldReplaceQuote,
    expectedQuoteDate: () => observedAt.slice(0, 10),
    currentQuoteProgress: () => ({ expected: 1, current: 1 }),
    storage: {
      getPortfolios: () => { throw new Error("Portfolio scan must not block known prices"); },
    },
    fetchClosingQuotes: async (symbols: string[], options: any) => {
      assert.deepEqual(Array.from(symbols), ["ASTEC.NS"]);
      const quotes = { "ASTEC.NS": { price: 674, currency: "INR", source: "screener", observedAt } };
      await options.onProgress(quotes);
      return quotes;
    },
    saveClosingQuoteSnapshot: async () => { saved = true; },
  };
  vm.createContext(sandbox);
  vm.runInContext(ts.transpileModule(`${ownerSource}\n${refreshSource}`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, sandbox);
  const result = await sandbox.refreshClosingQuoteSnapshot(context);
  assert.equal(saved, true);
  assert.equal(result.fetched, 1);
  assert.equal(context.quotes.get("ASTEC.NS").price, 674);
});
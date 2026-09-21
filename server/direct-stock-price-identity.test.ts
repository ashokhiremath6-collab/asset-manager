import { test } from "node:test";
import assert from "node:assert/strict";
import { datedStockPriceHolding } from "./direct-stock-dated-service";
import type { CompleteHistorySecurity } from "./direct-equity-complete-history";
import type { SecurityQuoteResolver } from "./security-master";
import { normalizeQuoteCompanyName, resolveApprovedQuoteSymbol } from "./live-quote-symbol";

const book = { id: "book", name: "Direct", type: "DIRECT_EQUITY", market: "India", currency: "INR" };
test("Sealmatic current and historical quotes repair the older approved BSE symbol", () => {
  const resolver = directory();
  const approved = { status: "listed", providerTicker: "543782.BO", market: "India" } as any;
  resolver.byAlias.set(normalizeQuoteCompanyName("Sealmatic India"), approved);
  const stock = security("Sealmatic India Ltd");
  assert.equal(datedStockPriceHolding(stock, book, resolver, 540)?.ticker, "SEALMATIC.BO");
  assert.equal(resolveApprovedQuoteSymbol({ companyName: stock.name }, approved, "India"), "SEALMATIC.BO");
  assert.equal(datedStockPriceHolding(stock, book, directory(), 540)?.ticker, "SEALMATIC.BO");
  assert.equal(stock.workingHistory?.ticker, null);
});

test("Financial Holdings historical ISIN overrides a truncated broker ticker without choosing CHOLAFIN", () => {
  const stock = security("CHOLAMANDALAM FINANC", "INE149A01033");
  stock.workingHistory!.ticker = "CHOLAMANDALA";
  const holding = datedStockPriceHolding(stock, book, directory(), 12);
  assert.equal(holding?.ticker, "CHOLAHLDNG.NS");
  assert.equal(stock.workingHistory!.ticker, "CHOLAMANDALA");
  assert.equal(resolveApprovedQuoteSymbol(
    { companyName: "Cholamandalam Financial Holdings Ltd." },
    { status: "listed", providerTicker: "CHOLAHLDNG", market: "India" }, "India",
  ), holding?.ticker);
  assert.equal(resolveApprovedQuoteSymbol({ isin: "INE121A01024" }, null, "India"), "CHOLAFIN.NS");
});

test("provider repairs never override a private identity", () => {
  assert.equal(resolveApprovedQuoteSymbol({ isin: "INE149A01033" },
    { status: "private", providerTicker: "543782.BO" }, "India"), undefined);
});
const security = (name: string, isin: string | null = null) => ({
  name, currency: "INR", workingHistory: { isin, ticker: null, portfolioId: "book", events: [], issues: [] },
} as unknown as CompleteHistorySecurity);
const directory = (): SecurityQuoteResolver => ({
  byId: new Map(), byIsin: new Map(), byTicker: new Map(), byAlias: new Map(),
});

test("blank imported tickers use approved company aliases for historical prices without changing the position", () => {
  const resolver = directory();
  resolver.byAlias.set(normalizeQuoteCompanyName("Banco India"), {
    status: "listed", providerTicker: "BANCOINDIA.NS", market: "India",
  } as any);
  const stock = security("Banco India");
  const before = structuredClone(stock);
  assert.equal(datedStockPriceHolding(stock, book, resolver, 18000)?.ticker, "BANCOINDIA.NS");
  assert.deepEqual(stock, before);
});

test("an approved ISIN mapping takes precedence over names and empty stored tickers", () => {
  const resolver = directory();
  resolver.byIsin.set("INE818A01017", { status: "listed", providerTicker: "ANTELOPUS.NS", market: "India" } as any);
  assert.equal(datedStockPriceHolding(security("Imported name", "INE818A01017"), book, resolver, 7000)?.ticker, "ANTELOPUS.NS");
});

test("unlisted directory entries do not fall back to a listed lookalike", () => {
  const resolver = directory();
  resolver.byAlias.set(normalizeQuoteCompanyName("Banco India"), { status: "unlisted", providerTicker: null } as any);
  assert.equal(datedStockPriceHolding(security("Banco India"), book, resolver, 10), null);
  const unknown = datedStockPriceHolding(security("No approved identifier example"), book, resolver, 10);
  assert.ok(!unknown?.ticker && !unknown?.isin);
});
import { test } from "node:test";
import assert from "node:assert/strict";
import { datedStockPriceHolding, datedStocksFromContext } from "./direct-stock-dated-service";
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

test("today's reconstructed boundary uses current shares and the page's exact dated mark without requiring inception purchases", async () => {
  const h = { id: "position", portfolioId: "book", entityId: "owner", companyName: "Example",
    workingHistoryKey: "position", currency: "INR", quantity: 10, currentValue: 999, snapshotDate: "2026-09-01" };
  const row = { id: "buy", portfolioId: "book", entityId: "owner", name: "Example", currency: "INR",
    appliedHoldingId: "position", tradeDate: "2026-08-01", action: "BUY", quantity: 10, amount: 100 };
  const context = { current: [h], prepared: [row], entityNames: { owner: "Owner" }, portfolios: [book], quoteResolver: directory() } as any;
  const marks = new Map([["position", { marketValue: 1234.56, priceDate: "2026-09-18", source: "historical_stock_close" as const }]]);
  const result = await datedStocksFromContext(context, "2026-09-21", "2026-09-21", "2026-09-21", marks);
  assert.equal(result.investments[0].endValue, 1234.56);
  assert.equal(result.investments[0].endValuationDate, "2026-09-18");
  assert.equal(result.investments[0].currentHoldingId, "position");
  assert.equal(result.investments[0].status, "ok");
  context.prepared[0].quantity = 9;
  const missingInception = await datedStocksFromContext(context, "2026-09-21", "2026-09-21", "2026-09-21", marks);
  assert.equal(missingInception.investments[0].status, "ok");
  assert.equal(missingInception.investments[0].closingQuantity, 10);
  assert.equal(missingInception.investments[0].endValue, 1234.56);
  context.current[0].quantity = -1;
  const invalid = await datedStocksFromContext(context, "2026-09-21", "2026-09-21", "2026-09-21", marks);
  assert.equal(invalid.investments[0].status, "unavailable");
  assert.equal(invalid.investments[0].endValue, null);
  context.current[0].quantity = 10;
  context.prepared[0].quantity = 10;
  const missing = await datedStocksFromContext(context, "2026-09-21", "2026-09-21", "2026-09-21", new Map());
  assert.equal(missing.investments[0].status, "unavailable");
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

test("an exited broker abbreviation follows only exact scoped source IDs to the approved directory", () => {
  const resolver = directory();
  resolver.byAlias.set(normalizeQuoteCompanyName("IOL Chemicals & Pharmaceuticals Ltd."), {
    id: "canonical-iol", status: "listed", providerTicker: "IOLCP", market: "India",
  } as any);
  const s = { ...security("IOL CHEMICALS & PHAR", "INE485C01029"), entityId: "owner",
    corporateActionHoldingIds: ["original"], quantityReconciliation: { status: "MATCHED" } } as any;
  const source = { id: "original", entityId: "owner", portfolioId: "book", currency: "INR",
    companyName: "IOL Chemicals & Pharmaceuticals Ltd." };
  assert.equal(datedStockPriceHolding(s, book, resolver, 28500, [source])?.ticker, "IOLCP.NS");
  for (const changed of [{ ...source, id: "other" }, { ...source, entityId: "other" },
    { ...source, portfolioId: "other" }, { ...source, currency: "USD" },
    { ...source, isin: "INE000000001" }]) {
    assert.ok(!datedStockPriceHolding(s, book, resolver, 28500, [changed])?.ticker);
  }
  assert.equal(s.workingHistory.ticker, null);
});

test("unlisted directory entries do not fall back to a listed lookalike", () => {
  const resolver = directory();
  resolver.byAlias.set(normalizeQuoteCompanyName("Banco India"), { status: "unlisted", providerTicker: null } as any);
  assert.equal(datedStockPriceHolding(security("Banco India"), book, resolver, 10), null);
  const unknown = datedStockPriceHolding(security("No approved identifier example"), book, resolver, 10);
  assert.ok(!unknown?.ticker && !unknown?.isin);
});
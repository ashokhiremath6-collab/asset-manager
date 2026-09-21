import { test } from "node:test";
import assert from "node:assert/strict";
import { datedStockPriceHolding } from "./direct-stock-dated-service";
import type { CompleteHistorySecurity } from "./direct-equity-complete-history";
import type { SecurityQuoteResolver } from "./security-master";
import { normalizeQuoteCompanyName } from "./live-quote-symbol";

const book = { id: "book", name: "Direct", type: "DIRECT_EQUITY", market: "India", currency: "INR" };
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
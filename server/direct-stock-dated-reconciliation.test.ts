import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { buildDatedStockHistory } from "./direct-stock-dated-history";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";
import {
  datedStockDisplayHolding, datedStocksFromContext, normalizeDatedStockCurrentIdentities,
} from "./direct-stock-dated-service";
import type { SecurityQuoteResolver } from "./security-master";

const owner = "owner-a";
const book = { id: "book-a", name: "Brokerage", type: "DIRECT_EQUITY", market: "India", currency: "INR" };
const approved = {
  id: "security-a", normalizedIsin: "INE000A01000", providerTicker: "EXAMPLE.NS",
  status: "listed", market: "India",
} as any;
function resolver(): SecurityQuoteResolver {
  return {
    byId: new Map([[approved.id, approved]]),
    byIsin: new Map([[approved.normalizedIsin, approved]]),
    byTicker: new Map([[approved.providerTicker, approved]]),
    byAlias: new Map(),
  };
}

function security(events: Array<{ id: string; action: string; date: string; quantity: number; amount: number }>,
  anchor: number | null, issues: string[] = []) {
  return {
    entityId: owner, entityName: "Owner A", securityKey: "isin:INE000A01000", name: "Example",
    currency: "INR", xirrPct: null, realizedGain: null, unrealizedGain: null, terminalValue: 0, flowCount: 0,
    flows: [], quantityReconciliation: { status: "MATCHED", currentQuantity: 0, ledgerQuantity: 0, difference: 0 },
    reconciliation: { manualRows: 0, contractRows: 0, matchedContractRows: 0, excludedRows: 0, status: "MANUAL_ONLY", warnings: [] },
    workingHistory: { portfolioId: book.id, isin: null, ticker: null, currentPositionQuantity: anchor, issues, events },
  } as any;
}
const value = async (_security: any, quantity: number, date: string) =>
  ({ marketValue: quantity * 10, priceDate: date, source: "historical_stock_close" as const });

test("dated scope omits past-only ledger buckets, keeps a current no-trade holding, and retains unknown later sells", async () => {
  const pastOnly = security([{ id: "old-buy", action: "BUY", date: "2025-12-01", quantity: 10, amount: 100 }], null);
  const currentOnly = security([], 7);
  currentOnly.securityKey = "holding:current";
  const unknownSell = security([{ id: "later-sell", action: "SELL", date: "2026-10-01", quantity: 4, amount: 40 }], null);
  const result = await buildDatedStockHistory({
    from: "2026-09-01", to: "2026-12-01", today: "2026-12-15",
    securities: [pastOnly, currentOnly, unknownSell], value,
  });
  assert.equal(result.investments.length, 2);
  assert.equal(result.investments.some(row => row.currentHoldingId === "current"), true);
  assert.equal(result.investments.some(row => row.currentHoldingId === null), true);
  assert.equal(result.investments.find(row => row.events.some(event => event.id === "later-sell"))?.quantityStatus, "unavailable");
  assert.equal(result.investments.find(row => row.currentHoldingId === "current")?.closingQuantity, 7);
});

test("saved purchase summaries do not keep an otherwise past-only unanchored bucket in dated scope", async () => {
  const result = await buildDatedStockHistory({
    from: "2026-09-01", to: "2026-12-01", today: "2026-12-15",
    securities: [security([
      { id: "saved-purchase:old", action: "BUY", date: "2026-10-01", quantity: 20, amount: 200 },
    ], null)], value,
  });
  assert.equal(result.investments.length, 0);
});

test("trusted exact security IDs fill blank current identifiers and exact broker ISINs bind to one position", () => {
  const holding = {
    id: "holding-a", portfolioId: book.id, entityId: owner, companyName: "Example",
    securityId: approved.id, isin: null, ticker: null, currency: "INR", quantity: 5,
    currentValue: 50, purchaseValue: 40, purchaseDate: "2026-01-01", workingHistoryKey: "holding-a",
  };
  const current = normalizeDatedStockCurrentIdentities([holding], resolver());
  assert.equal(current[0].isin, approved.normalizedIsin);
  assert.equal(current[0].ticker, approved.providerTicker);
  const broker = {
    id: "trade-a", portfolioId: book.id, entityId: owner, name: "Broker Example",
    isin: approved.normalizedIsin, currency: "INR", action: "BUY", quantity: 5,
    amount: 40, tradeDate: "2026-01-01",
  };
  const prepared = prepareDirectStockWorkingHistory(current, [broker] as any);
  assert.equal(prepared.length, 1);
  assert.equal(prepared[0].appliedHoldingId, holding.id);
  const report = buildDirectEquityCompleteHistory({ holdings: current, ledgerRows: prepared, terminalDate: "2026-12-15",
    includeWorkingHistory: true });
  assert.equal(report.currencies.flatMap(currency => currency.securities).length, 1);
  assert.equal(report.currencies[0].securities[0].securityKey, `holding:${holding.id}`);
});

test("a listed directory record without an ISIN does not invalidate a saved position ISIN", async () => {
  const incomplete = { ...approved, normalizedIsin: null };
  const lookup = resolver();
  lookup.byId.set(approved.id, incomplete);
  lookup.byIsin.clear();
  lookup.byTicker.set(approved.providerTicker, incomplete);
  const holding = {
    id: "holding-directory-gap", portfolioId: book.id, entityId: owner, companyName: "Example",
    securityId: approved.id, isin: approved.normalizedIsin, ticker: null, currency: "INR",
    quantity: 30, purchaseValue: 200, purchaseDate: "2025-01-01", currentValue: 300,
  };
  const current = normalizeDatedStockCurrentIdentities([holding], lookup);
  assert.equal(current[0].isin, approved.normalizedIsin);
  assert.equal(current[0].ticker, approved.providerTicker);
  assert.equal((current[0] as any).__datedStockIdentityIssue, undefined);
  assert.equal(incomplete.normalizedIsin, null, "read-time resolution must not rewrite the directory");
  const prepared = prepareDirectStockWorkingHistory(current, [{
    id: "later-sale", portfolioId: book.id, entityId: owner, appliedHoldingId: holding.id,
    isin: approved.normalizedIsin, name: "Example", currency: "INR", action: "SELL",
    quantity: 10, amount: 100, tradeDate: "2026-09-01",
  }]);
  const report = buildDirectEquityCompleteHistory({ holdings: current.map(h => ({
    ...h, workingHistoryKey: h.id,
  })), ledgerRows: prepared, terminalDate: "2026-10-04", includeWorkingHistory: true });
  const dated = await buildDatedStockHistory({ from: "2026-08-06", to: "2026-08-06",
    today: "2026-10-04", securities: report.currencies.flatMap(c => c.securities), value });
  assert.equal(dated.investments[0].closingQuantity, 40);
  assert.equal(dated.investments[0].endValue, 400);
  assert.equal(dated.investments[0].quantityStatus, "verified");
  assert.equal(dated.investments[0].status, "ok");
});

test("different known ISINs still block resolution even if the saved ISIN is absent from the directory", () => {
  const holding = {
    id: "holding-known-conflict", portfolioId: book.id, entityId: owner,
    securityId: approved.id, isin: "INE999A01000", ticker: null, currency: "INR", quantity: 5,
  };
  const current = normalizeDatedStockCurrentIdentities([holding], resolver());
  assert.equal(current[0].isin, holding.isin);
  assert.equal(current[0].ticker, null);
  assert.match((current[0] as any).__datedStockIdentityIssue, /Conflicting security identity/);
});

test("an ISIN belonging to another exact directory identity remains a conflict when the linked directory ISIN is missing", () => {
  const lookup = resolver();
  const incomplete = { ...approved, normalizedIsin: null };
  lookup.byId.set(approved.id, incomplete);
  const other = { ...approved, id: "security-other" };
  lookup.byIsin.set(approved.normalizedIsin, other);
  const current = normalizeDatedStockCurrentIdentities([{
    id: "holding-two-identities", securityId: approved.id, isin: approved.normalizedIsin,
    quantity: 5, currency: "INR",
  }], lookup);
  assert.match((current[0] as any).__datedStockIdentityIssue, /Conflicting security identity/);
});

test("conflicting saved identities remain unchanged and rejected links are never rebound", () => {
  const other = { ...approved, id: "security-b", normalizedIsin: "INE000B01000", providerTicker: "OTHER.NS" };
  const lookup = resolver();
  lookup.byId.set(other.id, other);
  lookup.byIsin.set(other.normalizedIsin, other);
  lookup.byTicker.set(other.providerTicker, other);
  const holding = {
    id: "holding-conflict", portfolioId: book.id, entityId: owner, companyName: "Example",
    securityId: approved.id, isin: other.normalizedIsin, ticker: other.providerTicker,
    currency: "INR", quantity: 5,
  };
  const current = normalizeDatedStockCurrentIdentities([holding], lookup);
  assert.equal(current[0].isin, other.normalizedIsin);
  assert.equal(current[0].ticker, other.providerTicker);
  assert.match((current[0] as any).__datedStockIdentityIssue, /Conflicting security identity/);
  const rejected = {
    id: "rejected", portfolioId: book.id, entityId: owner, name: "Example",
    isin: approved.normalizedIsin, currency: "INR", action: "BUY", quantity: 5, amount: 50,
    tradeDate: "2026-01-01", appliedHoldingId: holding.id, positionLinkBlocked: true,
  };
  const prepared = prepareDirectStockWorkingHistory(current, [rejected] as any);
  assert.equal(prepared[0].positionLinkBlocked, true);
  assert.equal(prepared[0].appliedHoldingId, holding.id);
});

test("source ISIN recovery requires the same exact position lineage and owner scope", () => {
  const prior = {
    id: "prior", portfolioId: book.id, entityId: owner, accountId: "acct-a", currency: "INR",
    positionId: "lineage-1", snapshotDate: "2026-01-01", isin: approved.normalizedIsin,
  };
  const latest = {
    id: "latest", portfolioId: book.id, entityId: owner, accountId: "acct-a", currency: "INR",
    positionId: "lineage-1", snapshotDate: "2026-09-01", isin: null,
  };
  assert.equal(normalizeDatedStockCurrentIdentities([latest], resolver(), [prior, latest])[0].isin, approved.normalizedIsin);
  const anotherOwner = { ...latest, id: "other-owner", entityId: "owner-b", isin: null };
  assert.equal(normalizeDatedStockCurrentIdentities([anotherOwner], resolver(), [prior, anotherOwner])[0].isin, null);
  const anotherAccount = { ...latest, id: "other-account", accountId: "acct-b", isin: null };
  assert.equal(normalizeDatedStockCurrentIdentities([anotherAccount], resolver(), [prior, anotherAccount])[0].isin, null);
});

test("dated API rows expose exact current holding metadata without financial fields", async () => {
  const holding = {
    id: "holding-display", portfolioId: book.id, entityId: owner, entityName: "Owner A",
    companyName: "Example Ltd", sector: "Industrials", isin: approved.normalizedIsin, ticker: approved.providerTicker,
    currency: "INR", quantity: 5, currentValue: 50, purchaseValue: 40,
    purchaseDate: "2026-01-01", accountId: "broker-account", workingHistoryKey: "holding-display",
  };
  const currentValue = new Map([[
    holding.id, { marketValue: 50, priceDate: "2026-12-15", source: "historical_stock_close" as const },
  ]]);
  const context = {
    current: [holding], prepared: [], entityNames: { [owner]: "Owner A" }, portfolios: [book], quoteResolver: resolver(),
  } as any;
  const result = await datedStocksFromContext(context, "2026-12-15", "2026-12-15", "2026-12-15", currentValue);
  const displayHolding = result.investments[0].displayHolding!;
  assert.deepEqual(displayHolding, {
    id: holding.id, companyName: holding.companyName, entityId: owner, entityName: "Owner A",
    sector: "Industrials", isin: approved.normalizedIsin, ticker: approved.providerTicker,
    portfolioId: book.id, portfolioName: book.name, accountId: "broker-account", purchaseDate: "2026-01-01",
  });
  assert.equal("quantity" in displayHolding, false);
});

test("ledger-only display metadata comes from its exact prepared broker row", () => {
  const security = {
    entityId: owner, entityName: "Owner A", securityKey: "historical:broker-position",
    name: "Broker Example", currency: "INR",
    workingHistory: { portfolioId: book.id, isin: approved.normalizedIsin, ticker: approved.providerTicker,
      events: [{ id: "trade-a", action: "BUY", date: "2026-01-01", quantity: 2, amount: 20 }] },
  } as any;
  const row = {
    id: "trade-a", portfolioId: book.id, portfolioName: book.name, entityId: owner, entityName: "Owner A",
    name: "Broker Example", isin: approved.normalizedIsin, ticker: approved.providerTicker,
  };
  const display = datedStockDisplayHolding(security, [], [row], [book]);
  assert.deepEqual(display, {
    id: security.securityKey, companyName: "Broker Example", entityId: owner, entityName: "Owner A",
    sector: null, isin: approved.normalizedIsin, ticker: approved.providerTicker,
    portfolioId: book.id, portfolioName: book.name, accountId: null, purchaseDate: null,
  });
});
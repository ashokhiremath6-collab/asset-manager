import assert from "node:assert/strict";
import test from "node:test";
import type { SecurityMaster } from "@shared/schema";
import {
  normalizeSecurityIsin,
  resolveSecurityFromDatabase,
  type SecurityQuoteResolver,
} from "./security-master";

function security(overrides: Partial<SecurityMaster>): SecurityMaster {
  return {
    id: "security-1",
    canonicalName: "Canonical Security",
    normalizedIsin: null,
    providerTicker: null,
    exchange: null,
    market: null,
    currency: null,
    status: "listed",
    source: "test",
    provenance: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  };
}

test("normalizes and preserves an imported ISIN for database identity", () => {
  assert.equal(normalizeSecurityIsin(" us 02079k-3059 "), "US02079K3059");
});

test("database resolver applies ISIN, ticker, then approved alias precedence", () => {
  const isinSecurity = security({ id: "isin", normalizedIsin: "US02079K3059", providerTicker: "GOOGL" });
  const tickerSecurity = security({ id: "ticker", providerTicker: "OTHER" });
  const aliasSecurity = security({ id: "alias", providerTicker: "ALIAS" });
  const resolver: SecurityQuoteResolver = {
    byId: new Map(),
    byIsin: new Map([["US02079K3059", isinSecurity]]),
    byTicker: new Map([["OTHER", tickerSecurity]]),
    byAlias: new Map([["imported name", aliasSecurity]]),
  };
  assert.equal(resolveSecurityFromDatabase({
    isin: "US02079K3059",
    ticker: "OTHER",
    companyName: "Imported Name",
  }, resolver)?.id, "isin");
  assert.equal(resolveSecurityFromDatabase({ ticker: "OTHER", companyName: "Imported Name" }, resolver)?.id, "ticker");
  assert.equal(resolveSecurityFromDatabase({ companyName: "Imported Name" }, resolver)?.id, "alias");
});

test("ambiguous exact tickers are rejected rather than guessed", () => {
  // loadSecurityQuoteResolver intentionally omits duplicate tickers from this map.
  const resolver: SecurityQuoteResolver = {
    byId: new Map(),
    byIsin: new Map(),
    byTicker: new Map(),
    byAlias: new Map(),
  };
  assert.equal(resolveSecurityFromDatabase({ ticker: "DUPLICATE", companyName: "No Approved Alias" }, resolver), undefined);
});

test("holding security_id makes database identity authoritative", () => {
  const row = security({ id: "persisted", providerTicker: "DBONLY" });
  const resolver: SecurityQuoteResolver = {
    byId: new Map([[row.id, row]]),
    byIsin: new Map(),
    byTicker: new Map(),
    byAlias: new Map(),
  };
  assert.equal(resolveSecurityFromDatabase({ securityId: row.id, ticker: "LEGACY" }, resolver)?.providerTicker, "DBONLY");
});
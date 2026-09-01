import assert from "node:assert/strict";
import test from "node:test";
import type { InstrumentIdentityResolution } from "@shared/schema";
import {
  collectIdentityCandidates,
  enrichHoldingIdentity,
  identityResolutionMap,
  normalizedInstrumentAlias,
} from "./instrument-identity";

const portfolio = {
  id: "account-1",
  name: "Broker",
  type: "MUTUAL_FUND",
  currency: "INR",
};

test("a later exact statement creates reusable evidence for the same account alias", () => {
  const holdings = new Map([
    ["old", [{ companyName: "Example Fund - Regular Growth", quantity: 10, currency: "INR" }]],
    ["new", [{ companyName: "Example Fund - Regular Growth", quantity: 12, currency: "INR", isin: "INF000000001" }]],
  ]);
  const candidates = collectIdentityCandidates({
    portfolios: [portfolio],
    snapshots: [
      { id: "old", portfolioId: portfolio.id, asOfDate: "2025-01-31", createdAt: new Date() },
      { id: "new", portfolioId: portfolio.id, asOfDate: "2026-01-31", createdAt: new Date() },
    ],
    holdings,
    trades: [],
  });
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].isin, "INF000000001");

  const resolution = {
    assetClass: portfolio.type,
    sourceScope: portfolio.id,
    aliasKey: normalizedInstrumentAlias("Example Fund - Regular Growth"),
    currency: "INR",
    status: "CONFIRMED",
    isin: "INF000000001",
    ticker: null,
    schemeCode: null,
    exchange: null,
  } as InstrumentIdentityResolution;
  const enriched = enrichHoldingIdentity(
    portfolio,
    holdings.get("old")![0],
    identityResolutionMap([resolution]),
  );
  assert.equal(enriched.isin, "INF000000001");
});

test("explicit source identifiers are never overwritten by alias evidence", () => {
  const resolution = {
    assetClass: portfolio.type,
    sourceScope: portfolio.id,
    aliasKey: normalizedInstrumentAlias("Example Fund"),
    currency: "INR",
    status: "CONFIRMED",
    isin: "INF000000001",
    ticker: null,
    schemeCode: null,
    exchange: null,
  } as InstrumentIdentityResolution;
  const enriched = enrichHoldingIdentity(
    portfolio,
    { companyName: "Example Fund", quantity: 1, currency: "INR", isin: "INF000000999" },
    identityResolutionMap([resolution]),
  );
  assert.equal(enriched.isin, "INF000000999");
});

test("one agreed ISIN connects an exact alias across accounts", () => {
  const resolution = {
    assetClass: portfolio.type,
    sourceScope: "account-with-new-statement",
    aliasKey: normalizedInstrumentAlias("Example Fund - Regular Growth"),
    currency: "INR",
    status: "CONFIRMED",
    isin: "INF000000001",
    ticker: null,
    schemeCode: null,
    exchange: null,
  } as InstrumentIdentityResolution;
  const oldAccount = { ...portfolio, id: "account-with-old-statement" };
  const enriched = enrichHoldingIdentity(
    oldAccount,
    { companyName: "  Example Fund - Regular Growth ", quantity: 10, currency: "INR" },
    identityResolutionMap([resolution]),
  );
  assert.equal(enriched.isin, "INF000000001");
});

test("conflicting ISINs keep a cross-account alias restricted", () => {
  const base = {
    assetClass: portfolio.type,
    aliasKey: normalizedInstrumentAlias("Example Fund"),
    currency: "INR",
    status: "CONFIRMED",
    ticker: null,
    schemeCode: null,
    exchange: null,
  };
  const resolutions = identityResolutionMap([
    { ...base, sourceScope: "account-1", isin: "INF000000001" },
    { ...base, sourceScope: "account-2", isin: "INF000000002" },
  ] as InstrumentIdentityResolution[]);
  const enriched = enrichHoldingIdentity(
    { ...portfolio, id: "account-3" },
    { companyName: "Example Fund", quantity: 10, currency: "INR" },
    resolutions,
  );
  assert.equal(enriched.isin, undefined);
});

test("cross-account ISIN connection never crosses asset class or currency", () => {
  const resolution = {
    assetClass: portfolio.type,
    sourceScope: "account-1",
    aliasKey: normalizedInstrumentAlias("Example Fund"),
    currency: "USD",
    status: "CONFIRMED",
    isin: "US0000000001",
    ticker: null,
    schemeCode: null,
    exchange: null,
  } as InstrumentIdentityResolution;
  const enriched = enrichHoldingIdentity(
    { ...portfolio, id: "account-2" },
    { companyName: "Example Fund", quantity: 10, currency: "INR" },
    identityResolutionMap([resolution]),
  );
  assert.equal(enriched.isin, undefined);
});

test("public NSE evidence supplies an exact missing equity ISIN", () => {
  const equity = { ...portfolio, id: "equity-account", type: "DIRECT_EQUITY" };
  const candidates = collectIdentityCandidates({
    portfolios: [equity],
    snapshots: [{ id: "statement", portfolioId: equity.id, asOfDate: "2026-08-31", createdAt: new Date() }],
    holdings: new Map([["statement", [{ companyName: "BHARTI AIRTEL LTD.", quantity: 1, currency: "INR" }]]]),
    trades: [],
  });
  assert.equal(candidates[0].isin, "INE397D01024");
  assert.equal(candidates[0].evidenceKind, "PUBLIC_REFERENCE");
  assert.match(candidates[0].evidenceId, /nseindia\.com/);
});

test("public AMFI evidence preserves the exact plan and supplies scheme identity", () => {
  const candidates = collectIdentityCandidates({
    portfolios: [portfolio],
    snapshots: [{ id: "statement", portfolioId: portfolio.id, asOfDate: "2026-08-31", createdAt: new Date() }],
    holdings: new Map([["statement", [{ companyName: "HDFC FLEXI CAP FUND(G)-DIRECT PLAN", quantity: 1, currency: "INR" }]]]),
    trades: [],
  });
  assert.equal(candidates[0].isin, "INF179K01UT0");
  assert.equal(candidates[0].schemeCode, "118955");
  assert.equal(candidates[0].evidenceKind, "PUBLIC_REFERENCE");
  assert.match(candidates[0].evidenceId, /amfiindia\.com/);
});

test("public evidence requires an exact alias and INR asset-class match", () => {
  const equity = { ...portfolio, id: "equity-account", type: "DIRECT_EQUITY" };
  const candidates = collectIdentityCandidates({
    portfolios: [equity],
    snapshots: [{ id: "statement", portfolioId: equity.id, asOfDate: "2026-08-31", createdAt: new Date() }],
    holdings: new Map([["statement", [
      { companyName: "Bharti Airtel", quantity: 1, currency: "INR" },
      { companyName: "BHARTI AIRTEL LTD.", quantity: 1, currency: "USD" },
    ]]]),
    trades: [],
  });
  assert.equal(candidates.length, 0);
});
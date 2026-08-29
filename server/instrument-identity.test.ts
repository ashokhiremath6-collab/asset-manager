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
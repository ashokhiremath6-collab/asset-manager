import assert from "node:assert/strict";
import test from "node:test";
import type { InstrumentIdentityResolution } from "@shared/schema";
import type { GainsHolding, GainsPortfolio } from "./historical-gains-valuation";
import { identityResolutionMap } from "./instrument-identity";
import { enrichLrsHoldingIdentity } from "./lrs-performance-identity";
import { internationalFundMappingScope } from "./lrs-fund-pricing";
import { listedSecurityMappingScope } from "./lrs-listed-pricing";

const portfolio: GainsPortfolio = {
  id: "lrs-account-1",
  name: "LRS – Stocks",
  type: "FOREIGN_STOCKS",
  currency: "INR",
};

function resolution(overrides: Partial<InstrumentIdentityResolution> = {}): InstrumentIdentityResolution {
  const holding = { companyName: "Microsoft Corp", accountId: "DBS 123", currency: "INR" };
  return {
    id: "mapping-1",
    tenantId: "tenant-1",
    assetClass: "FOREIGN_STOCKS",
    sourceScope: listedSecurityMappingScope(portfolio, holding),
    aliasKey: "MICROSOFT CORP",
    displayName: "Microsoft Corp",
    currency: "INR",
    isin: "US5949181045",
    ticker: "MSFT",
    schemeCode: null,
    exchange: "NASDAQ",
    status: "CONFIRMED",
    resolutionSource: "USER_CONFIRMED",
    evidenceMetadata: {
      instrumentKind: "LISTED_SECURITY",
      provider: "YAHOO",
      providerInstrumentKey: "MSFT",
      nativeCurrency: "USD",
      securityType: "ORDINARY_SHARE",
    },
    actorUserId: "user-1",
    reviewedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as InstrumentIdentityResolution;
}

function mapOf(row: InstrumentIdentityResolution) {
  return identityResolutionMap([row]);
}

test("period bridge consumes the account-scoped listed mapping used by the LRS page", () => {
  const holding: GainsHolding = {
    companyName: "Microsoft Corp",
    accountId: "DBS 123",
    currency: "INR",
    quantity: 2,
  };
  const enriched = enrichLrsHoldingIdentity(
    "tenant-1", portfolio, holding, mapOf(resolution()), [holding],
  );
  assert.equal(enriched.ticker, "MSFT");
  assert.equal(enriched.exchange, "NASDAQ");
  assert.equal(enriched.isin, "US5949181045");
  assert.equal(enriched.market, "global");
});

test("period bridge consumes the account-scoped international-fund mapping used by the LRS page", () => {
  const fundPortfolio: GainsPortfolio = {
    ...portfolio,
    name: "LRS – Equity Mutual Funds",
  };
  const holding: GainsHolding = {
    companyName: "Jupiter Gold & Silver Fund L USD Acc",
    accountId: "DBS 123",
    currency: "INR",
    quantity: 5,
  };
  const fundMapping = resolution({
    sourceScope: internationalFundMappingScope(fundPortfolio, holding),
    aliasKey: "JUPITER GOLD & SILVER FUND L USD ACC",
    displayName: holding.companyName,
    isin: "LU0999999999",
    ticker: "0P00017J97",
    exchange: "FUND",
    evidenceMetadata: {
      instrumentKind: "INTERNATIONAL_FUND",
      provider: "YAHOO",
      providerInstrumentKey: "0P00017J97",
      nativeCurrency: "USD",
    },
  });
  const enriched = enrichLrsHoldingIdentity(
    "tenant-1", fundPortfolio, holding, mapOf(fundMapping), [holding],
  );
  assert.equal(enriched.ticker, "0P00017J97");
  assert.equal(enriched.isin, "LU0999999999");
});

test("period bridge rejects wrong-account and wrong-tenant mappings", () => {
  const wrongAccount: GainsHolding = {
    companyName: "Microsoft Corp",
    accountId: "DBS 999",
    currency: "INR",
    quantity: 2,
  };
  assert.equal(
    enrichLrsHoldingIdentity("tenant-1", portfolio, wrongAccount, mapOf(resolution()), [wrongAccount]).ticker,
    undefined,
  );

  const correctAccount: GainsHolding = {
    companyName: "Microsoft Corp",
    accountId: "DBS 123",
    currency: "INR",
    quantity: 2,
  };
  assert.equal(
    enrichLrsHoldingIdentity(
      "tenant-1",
      portfolio,
      correctAccount,
      mapOf(resolution({ tenantId: "tenant-2" })),
      [correctAccount],
    ).ticker,
    undefined,
  );
});

test("period bridge preserves source exact identifiers while adding missing mapping fields", () => {
  const holding: GainsHolding = {
    companyName: "Microsoft Corp",
    accountId: "DBS 123",
    currency: "INR",
    quantity: 2,
    rawRowJson: {
      ISIN: "US0000000001",
      symbol: "SOURCE",
      exchange: "NYSE",
    },
  };
  const sourceScopedMapping = resolution({
    sourceScope: listedSecurityMappingScope(portfolio, holding),
  });
  const enriched = enrichLrsHoldingIdentity(
    "tenant-1", portfolio, holding, mapOf(sourceScopedMapping), [holding],
  );
  assert.equal(enriched.isin, "US0000000001");
  assert.equal(enriched.ticker, "SOURCE");
  assert.equal(enriched.exchange, "NYSE");
});

test("period bridge retains classifier and automatic exact-provenance safeguards", () => {
  const holding: GainsHolding = {
    companyName: "Microsoft Corp",
    accountId: "DBS 123",
    currency: "INR",
    quantity: 2,
  };
  const unsafeAutomatic = resolution({
    resolutionSource: "AUTO_EXACT",
    evidenceMetadata: {
      instrumentKind: "LISTED_SECURITY",
      provider: "YAHOO",
      nativeCurrency: "USD",
      securityType: "ORDINARY_SHARE",
    },
  });
  assert.equal(
    enrichLrsHoldingIdentity(
      "tenant-1", portfolio, holding, mapOf(unsafeAutomatic), [holding],
    ).ticker,
    undefined,
  );
});
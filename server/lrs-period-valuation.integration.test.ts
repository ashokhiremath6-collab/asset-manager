import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import type { InstrumentIdentityResolution } from "@shared/schema";
import { instrumentPriceObservations } from "@shared/schema";
import { db } from "./db";
import {
  historicalHoldingValue,
  historicalResolvedLrsHoldingValue,
  type GainsPortfolio,
} from "./historical-gains-valuation";
import { buildPeriodPerformanceReport } from "./period-performance";
import { buildDashboardBridge } from "@shared/dashboard-bridge";
import { identityResolutionMap } from "./instrument-identity";
import { periodLrsMapping, resolveLrsHoldingForPeriod } from "./lrs-period-valuation";

const providerKeys = [
  "TASK142:AMOVA.SI",
  "TASK142:QQQ",
  "TASK142:VWRA.L",
  "XTSINR=X",
];

before(async () => {
  await db.delete(instrumentPriceObservations).where(inArray(
    instrumentPriceObservations.providerInstrumentKey,
    providerKeys,
  ));
  await db.insert(instrumentPriceObservations).values([
    {
      provider: "YAHOO", providerInstrumentKey: providerKeys[0],
      observationDate: "2026-08-28", unitPrice: "10", currency: "XTS",
      evidenceMetadata: { source: "test" },
    },
    {
      provider: "YAHOO", providerInstrumentKey: providerKeys[1],
      observationDate: "2026-08-28", unitPrice: "20", currency: "XTS",
      evidenceMetadata: { source: "test" },
    },
    {
      provider: "YAHOO", providerInstrumentKey: providerKeys[2],
      observationDate: "2026-08-28", unitPrice: "30", currency: "XTS",
      evidenceMetadata: { source: "test" },
    },
    {
      provider: "YAHOO", providerInstrumentKey: providerKeys[3],
      observationDate: "2026-08-28", unitPrice: "83", currency: "INR",
      evidenceMetadata: { source: "test" },
    },
  ]);
});

after(async () => {
  await db.delete(instrumentPriceObservations).where(and(
    inArray(instrumentPriceObservations.providerInstrumentKey, providerKeys),
    eq(instrumentPriceObservations.observationDate, "2026-08-28"),
  ));
});

const portfolio: GainsPortfolio = {
  id: "lrs-portfolio", name: "LRS – Holdings", type: "FOREIGN_STOCKS", currency: "INR",
};

function mapping(
  name: string,
  provider: "YAHOO" | "FT_FUNDS",
  providerInstrumentKey: string,
  instrumentKind: "INTERNATIONAL_FUND" | "LISTED_SECURITY",
): InstrumentIdentityResolution {
  return {
    id: `mapping-${name}`, tenantId: "tenant-task142", assetClass: "FOREIGN_STOCKS",
    sourceScope: `lrs-portfolio:account:DBS:alias:${name}:INR`, aliasKey: name,
    displayName: name, currency: "INR", ticker: providerInstrumentKey,
    isin: null, schemeCode: null, exchange: instrumentKind === "LISTED_SECURITY" ? "NASDAQ" : null,
    status: "CONFIRMED", resolutionSource: "USER_CONFIRMED",
    evidenceMetadata: {
      instrumentKind, provider, providerInstrumentKey, nativeCurrency: "XTS",
      ...(instrumentKind === "LISTED_SECURITY" ? { securityType: "ETF" } : {}),
    },
    actorUserId: "user-task142", reviewedAt: new Date(),
    createdAt: new Date(), updatedAt: new Date(),
  };
}

test("resolved Amova, QQQ, and VWRA holdings contribute native price times dated FX", async () => {
  const cases = [
    ["AMOVA SINGAPORE DIVIDEND EQUITY FUND", "YAHOO", providerKeys[0], "INTERNATIONAL_FUND", 1, 830],
    ["QQQ", "YAHOO", providerKeys[1], "LISTED_SECURITY", 2, 3320],
    ["VWRA", "YAHOO", providerKeys[2], "LISTED_SECURITY", 3, 7470],
  ] as const;
  for (const [name, provider, key, kind, quantity, expected] of cases) {
    const result = await historicalResolvedLrsHoldingValue(
      portfolio,
      { companyName: name, accountId: "DBS", currency: "INR", quantity },
      mapping(name, provider, key, kind),
      "2026-08-31",
    );
    assert.equal(result?.marketValue, expected);
    assert.equal(result?.priceDate, "2026-08-28");
  }
});

test("resolved LRS valuation uses the latest exact dated price without a seven-day cutoff", async () => {
  const result = await historicalResolvedLrsHoldingValue(
    portfolio,
    { companyName: "QQQ", accountId: "DBS", currency: "INR", quantity: 2 },
    mapping("QQQ", "YAHOO", providerKeys[1], "LISTED_SECURITY"),
    "2026-09-10",
  );
  assert.deepEqual(result, {
    marketValue: 3320,
    priceDate: "2026-08-28",
    source: "historical_stock_close",
  });
});

test("period report and dashboard bridge include every safely resolved LRS boundary", async () => {
  const fundPortfolio = { ...portfolio, id: "lrs-fund", name: "LRS – Mutual Funds" };
  const listedPortfolio = { ...portfolio, id: "lrs-listed", name: "LRS – Stocks" };
  const holdingsBySnapshot = new Map([
    ["fund-open", [{ companyName: "AMOVA SINGAPORE DIVIDEND EQUITY FUND", accountId: "DBS", currency: "INR", quantity: 1 }]],
    ["fund-close", [{ companyName: "AMOVA SINGAPORE DIVIDEND EQUITY FUND", accountId: "DBS", currency: "INR", quantity: 1 }]],
    ["listed-open", [
      { companyName: "QQQ", accountId: "DBS", currency: "INR", quantity: 2 },
      { companyName: "VWRA", accountId: "HSBC", currency: "INR", quantity: 3 },
    ]],
    ["listed-close", [
      { companyName: "QQQ", accountId: "DBS", currency: "INR", quantity: 2 },
      { companyName: "VWRA", accountId: "HSBC", currency: "INR", quantity: 3 },
    ]],
  ]);
  const mappings = identityResolutionMap([
    {
      ...mapping("AMOVA SINGAPORE DIVIDEND EQUITY FUND", "YAHOO", providerKeys[0], "INTERNATIONAL_FUND"),
      sourceScope: "lrs-fund:account:DBS:alias:AMOVA SINGAPORE DIVIDEND EQUITY FUND:INR",
    },
    {
      ...mapping("QQQ", "YAHOO", providerKeys[1], "LISTED_SECURITY"),
      sourceScope: "lrs-listed:listed:account:DBS:alias:QQQ:INR",
    },
    {
      ...mapping("VWRA", "YAHOO", providerKeys[2], "LISTED_SECURITY"),
      sourceScope: "lrs-listed:listed:account:HSBC:alias:VWRA:INR",
      exchange: "LSE",
    },
  ]);
  const portfolios = [fundPortfolio, listedPortfolio];
  const report = await buildPeriodPerformanceReport({
    startDate: "2026-08-30",
    endDate: "2026-08-31",
    portfolios,
    snapshots: [
      { id: "fund-open", portfolioId: fundPortfolio.id, asOfDate: "2026-08-20", createdAt: new Date("2026-08-21") },
      { id: "fund-close", portfolioId: fundPortfolio.id, asOfDate: "2026-08-30", createdAt: new Date("2026-08-31") },
      { id: "listed-open", portfolioId: listedPortfolio.id, asOfDate: "2026-08-20", createdAt: new Date("2026-08-21") },
      { id: "listed-close", portfolioId: listedPortfolio.id, asOfDate: "2026-08-30", createdAt: new Date("2026-08-31") },
    ],
    getHoldings: async (snapshotId) => {
      const rows = holdingsBySnapshot.get(snapshotId) || [];
      const snapshotPortfolio = snapshotId.startsWith("fund") ? fundPortfolio : listedPortfolio;
      return rows.map((row) => resolveLrsHoldingForPeriod(snapshotPortfolio, row, mappings, rows));
    },
    valueHolding: async (sourcePortfolio, holding, requestedDate) => {
      const resolved = periodLrsMapping(holding);
      return resolved
        ? historicalResolvedLrsHoldingValue(sourcePortfolio, holding, resolved, requestedDate)
        : historicalHoldingValue(sourcePortfolio, holding, requestedDate);
    },
    tradeTransactions: [],
    pmsCashFlows: [],
    matchesEntity: () => true,
  });
  assert.equal(report.investments.length, 3);
  assert.ok(report.investments.every((row) => row.status === "ok"));
  const bridge = buildDashboardBridge(report);
  const total = bridge.currencyTotals.find((row) => row.currency === "INR")!;
  assert.equal(total.coveredOpening, 11_620);
  assert.equal(total.coveredClosing, 11_620);
});

test("period resolver does not carry a QQQ alias across accounts", () => {
  const listedPortfolio = { ...portfolio, id: "lrs-listed", name: "LRS – Stocks" };
  const qqq = {
    ...mapping("QQQ", "YAHOO", providerKeys[1], "LISTED_SECURITY"),
    sourceScope: "lrs-listed:listed:account:DBS:alias:QQQ:INR",
  };
  const holding = { companyName: "QQQ", accountId: "HSBC", currency: "INR", quantity: 2 };
  const resolved = resolveLrsHoldingForPeriod(
    listedPortfolio,
    holding,
    identityResolutionMap([qqq]),
    [holding],
  );
  assert.equal(periodLrsMapping(resolved), null);
  assert.equal(resolved.ticker, undefined);
});
import assert from "node:assert/strict";
import test from "node:test";
import { buildPortfolioHealth, portfolioHealthMarkdown, type HealthAccount, type HealthPosition } from "@shared/portfolio-health";
import { buildInsightValuationBasis } from "@shared/ai-insight-valuation";
import { adaptHealthAccounts, healthDate } from "./portfolio-health-store";

const date = "2026-10-20";
const basis = buildInsightValuationBasis({
  totalValue: 370e7, typeBreakdown: { "Direct Equity": 26e7, "Mutual Funds": 22e7, PMS: 71e7, "Real Estate": 251e7 },
}, date, "Selected entities");
const stock = (id: string, valueInr: number, identity = "isin:INE001A01010"): HealthPosition => ({
  id, name: id, valueInr, identity, sector: "Technology", date, currency: "INR", kind: "stock",
});
const account = (id: string, assetClass: string, valueInr: number, positions: HealthPosition[]): HealthAccount => ({
  id, name: id, assetClass, valueInr, date, positions,
});
const sources = [
  account("Direct holdings · Owner A", "Direct Equity", 26e7, [stock("Direct shares", 2e7)]),
  account("Equity MF · Owner A", "Mutual Funds", 22e7, [{
    ...stock("Fund units", 10e7), kind: "wrapper",
    constituents: [{ identity: "isin:INE001A01010", name: "Same stock in fund", sector: "Technology", weightPct: 10, date: "2026-09-30" }],
  }]),
  account("PMS · Owner B", "PMS", 71e7, [stock("PMS shares", 3e7)]),
];

test("combines exact stocks and sectors across instruments without adding wrapper values", () => {
  const report = buildPortfolioHealth(basis, sources);
  assert.equal(report.overlap.stocks.length, 1);
  assert.equal(report.overlap.stocks[0].valueInr, 6e7); // 2 + 10% of 10 + 3
  assert.equal(report.overlap.sectors[0].valueInr, 6e7);
  assert.equal(report.overlap.stocks[0].allocationPct, 6 / 370 * 100);
  assert.equal(report.overlap.stocks[0].overlapping, true);
  assert.equal(report.overlap.stocks[0].contributions.length, 3);
  assert.equal(report.overlap.stocks[0].contributions[1].date, "2026-09-30");
  assert.equal(report.overlap.stocks[0].contributions[1].valuationDate, date);
  assert.equal(report.checks.length, 6);
  assert.equal(report.observations.length, 3);
  assert.ok(report.actions.length <= 3);
  assert.doesNotMatch(portfolioHealthMarkdown(report), /score out of|top performers|buy now|set a target weight/i);
});

test("duplicate snapshots and positions do not multiply exposure", () => {
  const duplicated = structuredClone(sources);
  duplicated.push(structuredClone(duplicated[0]));
  duplicated[0].positions.push(structuredClone(duplicated[0].positions[0]));
  assert.equal(buildPortfolioHealth(basis, duplicated).overlap.stockCoveredInr, 6e7);
});

test("missing identifiers stay unknown; name similarity does not establish stock overlap", () => {
  const rows = structuredClone(sources);
  rows[0].positions[0].identity = null;
  rows[1].positions[0].constituents![0].identity = null;
  const report = buildPortfolioHealth(basis, rows);
  assert.equal(report.overlap.stockCoveredInr, 3e7);
  assert.equal(report.overlap.sectorCoveredInr, 6e7); // Explicit sector evidence remains usable.
  assert.equal(report.overlap.stocks[0].overlapping, false);
});

test("overallocated, future-dated, duplicate and undated constituent evidence fails closed", () => {
  for (const parts of [
    [{ identity: "x", name: "x", sector: "Tech", weightPct: 101, date }],
    [{ identity: "x", name: "x", sector: "Tech", weightPct: 5, date: "2026-10-21" }],
    [{ identity: "x", name: "x", sector: "Tech", weightPct: 5, date: "" }],
    [{ identity: "x", name: "x", sector: "Tech", weightPct: 50, date },
      { identity: "x", name: "x", sector: "Tech", weightPct: 50, date }],
  ]) {
    const row = account("MF", "Mutual Funds", 22e7, [{ ...stock("Fund", 10e7), kind: "wrapper", constituents: parts }]);
    const report = buildPortfolioHealth(basis, [row]);
    assert.equal(report.overlap.stockCoveredInr, 0);
    assert.equal(report.overlap.rejectedEvidenceCount, 1);
  }
});

test("account and class budget conflicts never rescale stocks or create balancing exposure", () => {
  const aboveAccount = account("Direct", "Direct Equity", 1, [stock("x", 2)]);
  const aboveClass = account("Direct", "Direct Equity", 30e7, [stock("x", 29e7)]);
  for (const row of [aboveAccount, aboveClass]) {
    const report = buildPortfolioHealth(basis, [row]);
    assert.equal(report.overlap.stocks.length, 0);
    assert.equal(report.overlap.rejectedEvidenceCount, 1);
  }
});

test("lists are bounded to five stocks and three sectors and use the complete wealth denominator", () => {
  const positions = Array.from({ length: 8 }, (_, i) => ({
    ...stock(`S${i}`, 1e7, `isin:TEST${i}`), sector: `Sector ${i}`,
  }));
  const report = buildPortfolioHealth(basis, [account("Direct", "Direct Equity", 26e7, positions)]);
  assert.equal(report.overlap.stocks.length, 5);
  assert.equal(report.overlap.sectors.length, 3);
  assert.equal(report.overlap.stockCoveredInr, 8e7); // Coverage includes rows outside the top-five view.
  assert.equal(report.overlap.stocks[0].allocationPct, 1 / 370 * 100);
});

test("empty and zero-value scopes still have six explicit checks, not invented stock or currency exposure", () => {
  const report = buildPortfolioHealth(buildInsightValuationBasis({ totalValue: 0, typeBreakdown: {} }, date, "Selected"), []);
  assert.equal(report.checks.length, 6);
  assert.equal(report.overlap.stocks.length, 0);
  assert.equal(report.overlap.stockCoveragePct, null);
  assert.match(report.checks.find(row => row.id === "currency")!.finding, /unavailable/);
});

test("adapter links curated ticker and ISIN, rejects conflicting identities and never uses names", () => {
  const evidence = [{
    id: "A", name: "A", assetClass: "Direct Equity", valueInr: 100, date: "20-Oct-2026",
    positions: [
      { id: "s1", companyName: "Same name", isin: "INE001A01010", ticker: "EXACT.NS", currentValueInr: 40 },
      { id: "s2", companyName: "Other spelling", ticker: "EXACT.NS", currentValueInr: 30 },
      { id: "s3", companyName: "Same name", currentValueInr: 20 },
      { id: "s4", companyName: "Conflict", isin: "INE002A01010", ticker: "EXACT.NS", currentValueInr: 10 },
    ],
  }];
  const accounts = adaptHealthAccounts(evidence,
    [{ id: "known", normalizedIsin: "INE001A01010", providerTicker: "EXACT.NS", market: "India" }],
    [{ ticker: "EXACT.NS", market: "India", sector: "Technology" }]);
  assert.equal(accounts[0].positions[0].identity, accounts[0].positions[1].identity);
  assert.equal(accounts[0].positions[2].identity, null);
  assert.equal(accounts[0].positions[3].identity, null);
  assert.equal(accounts[0].positions[1].sector, "Technology");
  assert.equal(accounts[0].positions[0].date, date);
  assert.equal(healthDate("01/02/2026"), null);
});

test("LRS ordinary shares retain names and ISIN-linked sectors without requiring a row ticker", () => {
  const accounts = adaptHealthAccounts([{
    id: "lrs:USD", name: "DBS", assetClass: "LRS", valueInr: 100, date,
    positions: [
      { id: "tech", name: "Recorded tech issuer", isin: "US0378331005", investmentType: "ORDINARY SHARES", currentValueInr: 40 },
      { id: "unclassified", name: "Another ordinary share", investmentType: "ORDINARY SHARES", currentValueInr: 30 },
      { id: "note", name: "ELN linked to tech issuers", investmentType: "ELN", currentValueInr: 30 },
    ],
  }], [
    { id: "apple", normalizedIsin: "US0378331005", providerTicker: "AAPL", market: "US" },
  ], [{ ticker: "AAPL", market: "US", sector: "Technology" }]);
  assert.equal(accounts[0].positions[0].kind, "stock");
  assert.equal(accounts[0].positions[0].name, "Recorded tech issuer");
  assert.equal(accounts[0].positions[0].sector, "Technology");
  assert.equal(accounts[0].positions[1].kind, "stock");
  assert.equal(accounts[0].positions[2].kind, "unknown");
  const report = buildPortfolioHealth(
    buildInsightValuationBasis({ totalValue: 100, typeBreakdown: { LRS: 100 } }, date, "Selected"),
    accounts,
  );
  assert.equal(report.overlap.sectorCoveredInr, 40);
  assert.equal(report.overlap.stockCoveredInr, 40);
  assert.equal(report.recordedInstruments?.length, 3);
  assert.equal(report.recordedInstruments?.[2].instrumentType, "ELN");
});

test("full recorded inventory includes tech holdings outside the five largest stocks without inventing sectors", () => {
  const positions = Array.from({ length: 6 }, (_, i) => ({
    ...stock(`Stock ${i}`, (7 - i) * 100, `isin:${i}`), sector: null,
  }));
  positions[5].name = "Smaller technology holding";
  const total = positions.reduce((sum, p) => sum + p.valueInr!, 0);
  const report = buildPortfolioHealth(
    buildInsightValuationBasis({ totalValue: total, typeBreakdown: { "Direct Equity": total } }, date, "Selected"),
    [account("Direct", "Direct Equity", total, positions)],
  );
  assert.equal(report.overlap.stocks.length, 5);
  assert.equal(report.recordedInstruments?.length, 6);
  assert.equal(report.recordedInstruments?.[5].name, "Smaller technology holding");
  assert.equal(report.overlap.allStocks?.length, 6);
  assert.equal(report.overlap.allStocks?.[5].name, "Smaller technology holding");
  assert.equal(report.overlap.sectorCoveredInr, 0); // Unknown, never a calculated tech zero.
});

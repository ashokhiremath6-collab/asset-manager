import assert from "node:assert/strict";
import test from "node:test";
import { buildCanonicalRowSlices } from "./current-value-aggregation";
import { privateInvestmentToPrivateEquityFund } from "./private-investment-reclassification";

test("active private investment moves to PE without changing owner or valuation", () => {
  const fund = privateInvestmentToPrivateEquityFund({
    companyName: "Green Stone",
    entityId: "ashok",
    sector: "CleanTech",
    investmentDate: "2026-08-14",
    amountInvested: 3_366_000,
    currentValuation: 3_366_000,
    currency: "INR",
    status: "Active",
  });

  assert.equal(fund.fundName, "Green Stone");
  assert.equal(fund.entityId, "ashok");
  assert.equal(fund.committedCapital, 3_366_000);
  assert.equal(fund.calledCapital, 3_366_000);
  assert.equal(fund.nav, 3_366_000);
  assert.equal(fund.status, "Active");
  assert.equal(fund.vintageYear, 2026);
});

test("exited investment moves distributions and has no remaining NAV", () => {
  const fund = privateInvestmentToPrivateEquityFund({
    companyName: "Realized Fund",
    amountInvested: 100,
    currentValuation: 120,
    exitAmount: 140,
    exitDate: "2025-03-31",
    status: "Exited",
  }, { sourceRecordId: "source-123" });

  assert.equal(fund.status, "Fully Realized");
  assert.equal(fund.distributions, 140);
  assert.equal(fund.nav, 0);
  assert.match(fund.notes, /Exit date: 2025-03-31/);
  assert.match(fund.notes, /private_investment:source-123/);
});

test("partially exited current value is unchanged by reclassification", () => {
  const source = {
    id: "pi-partial",
    companyName: "Partial Fund",
    status: "Partially Exited",
    amountInvested: 100,
    currentValuation: 60,
    currency: "INR",
  };
  const before = buildCanonicalRowSlices({ privateInvestments: [source] }, new Map([["INR", 1]]));
  const destination = {
    id: "pe-partial",
    ...privateInvestmentToPrivateEquityFund(source),
  };
  const after = buildCanonicalRowSlices({ privateEquity: [destination] }, new Map([["INR", 1]]));

  assert.equal(before.slices[0]?.valueInr, 60);
  assert.equal(after.slices[0]?.valueInr, 60);
});
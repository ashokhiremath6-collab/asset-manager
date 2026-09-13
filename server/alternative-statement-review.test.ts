import { strict as assert } from "node:assert";
import { test } from "node:test";
import { alternativeStatementReview, alternativeReturnDisclosure } from "./alternative-statement-review";
import { calculatePmsXirrComparison } from "./pms-cash-flow-xirr";

test("recorded payout reproduces the return without duplicating income or asserting verified coverage", () => {
  const result = calculatePmsXirrComparison({
    flows: [{ date: "2026-08-31", amount: 312999.71875, type: "DISTRIBUTION" }],
    currentValue: 21101718, terminalDate: "2026-08-31",
    expectedOpeningDate: "2026-06-16",
    openingPurchase: { date: "2026-06-16", amount: 19999000 },
    includeCashFlows: true,
  });
  assert.equal(result.totalReturned, 312999.71875);
  assert.equal(result.totalInvested, 19999000);
  assert.equal((result.calculatedPostTaxXirr! * 100).toFixed(2), "38.89");
  const disclosure = alternativeReturnDisclosure(34);
  assert.equal(disclosure.reportedReturnComparable, false);
  assert.equal(disclosure.reportedReturnLabel, "Statement-reported annualized yield");
  assert.match(disclosure.historyReviewNote, /User-entered payment dates are used/);
  assert.equal(alternativeReturnDisclosure(null).reportedReturnComparable, true);
});
import type { PmsStatementParseResult } from "./screenshot-parser";

const fixture = (): PmsStatementParseResult => ({
  fundName: "Example AIF", asOfDate: "2026-08-31", invested: null,
  currentValue: 21101718, irrPct: null, rSI: 34,
  r1m: null, r3m: null, r1y: null, r3y: null, r5y: null,
  capitalFlows: [], documentType: "pms",
  errors: ["Preserve PMS initial capital", "No dated cash flows extracted"],
  capitalEvidence: {
    statementKind: "holdings", initialInvestment: null, initialInvestmentLabel: null,
    holdingsCost: 19999000, unrealizedGain: 1102718,
    currentValueLabel: "Market Value", warnings: ["Preserve PMS initial capital"],
  },
});

test("Alternatives use full holding cost without changing PMS capital evidence, yield or flows", () => {
  const original = fixture();
  const result = alternativeStatementReview(original);
  assert.equal(result.invested, 19999000);
  assert.equal(result.currentValue, 21101718);
  assert.equal(result.currentValue! - result.invested!, 1102718);
  assert.equal(result.rSI, 34);
  assert.equal(result.irrPct, null);
  assert.deepEqual(result.capitalFlows, []);
  assert.deepEqual(result.errors, ["No dated cash flows extracted"]);
  assert.equal(original.invested, null);
  assert.equal(original.capitalEvidence?.initialInvestment, null);
});

test("missing cost stays unavailable, not zero; malformed and non-investment documents are not promoted", () => {
  for (const cost of [null, NaN, Infinity, -1]) {
    const original = fixture();
    original.capitalEvidence!.holdingsCost = cost;
    assert.equal(alternativeStatementReview(original), original);
  }
  const original = fixture();
  original.documentType = "non_pms";
  assert.equal(alternativeStatementReview(original), original);
});

test("explicit zero and decimal costs are preserved; reconciliation warnings remain visible", () => {
  for (const cost of [0, 19999000.25]) {
    const original = fixture();
    original.capitalEvidence!.holdingsCost = cost;
    original.errors.push("Holdings cost + unrealised gain does not equal market value.");
    const result = alternativeStatementReview(original);
    assert.equal(result.invested, cost);
    assert.ok(result.errors.includes("Holdings cost + unrealised gain does not equal market value."));
  }
});
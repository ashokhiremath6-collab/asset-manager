import { strict as assert } from "node:assert";
import { test } from "node:test";
import { alternativeStatementReview } from "./alternative-statement-review";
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
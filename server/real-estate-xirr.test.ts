import test from "node:test";
import assert from "node:assert/strict";
import { attachRealEstateXirr, attachCurrentRealEstateXirr } from "./real-estate-xirr";
const property = { id: "home", tenantId: "tenant", entityId: "owner", currentValue: 1210,
  purchasePrice: 1000, purchaseDate: "2020-01-01", rentalIncome: 500, loanOutstanding: 800 };
const evidence = { tenantId: "tenant", entityId: "owner", assetId: "home", currency: "INR" };
const buy = { ...evidence, id: "buy", type: "INVESTMENT", date: "2023-01-01", amount: "1000" };
const mark = { ...evidence, id: "mark", valuationDate: "2025-01-01", amount: "1210" };
const run = (flows: any[] = [buy], marks: any[] = [mark], improvements: any[] = []) =>
  attachRealEstateXirr([property], flows, marks, improvements, "2025-02-01")[0];

test("approved register-only XIRR uses purchase cost and today's current value without changing records", () => {
  const source = { ...property, purchaseDate: "01-01-2023" };
  const original = structuredClone(source);
  const result = attachCurrentRealEstateXirr([source], "2025-01-01")[0];
  assert(Math.abs(result.irrPct - 10) < 0.02);
  assert.equal(result.performance.asOfDate, "2025-01-01");
  assert.equal(result.xirrCashFlows.length, 2);
  assert.deepEqual(result.xirrCashFlows.map(row => row.amount), [-1000, 1210]);
  assert(Math.abs(attachCurrentRealEstateXirr([{ ...source, currentValue: 1000 }], "2025-01-01")[0].irrPct!) < 0.000001);
  assert(attachCurrentRealEstateXirr([{ ...source, currentValue: 1440 }], "2025-01-01")[0].irrPct! > result.irrPct!);
  assert(attachCurrentRealEstateXirr([source], "2026-01-01")[0].irrPct! < result.irrPct!);
  assert(attachCurrentRealEstateXirr([{ ...source, purchaseDate: "2024-01-01" }], "2025-01-01")[0].irrPct! > result.irrPct!);
  assert.deepEqual(source, original);
});

test("current-register XIRR keeps genuinely invalid dates and amounts unavailable", () => {
  for (const row of [
    { ...property, purchaseDate: null }, { ...property, purchaseDate: "2027-01-01" },
    { ...property, purchaseDate: "2025-01-01" },
    { ...property, purchasePrice: null }, { ...property, purchasePrice: 0 },
    { ...property, currentValue: null }, { ...property, currentValue: -1 },
  ]) {
    const result = attachCurrentRealEstateXirr([row], "2025-01-01")[0];
    assert.equal(result.irrPct, null);
    assert(result.performance.unavailableReason);
  }
});

test("saved dated evidence computes property XIRR without inferring register cash flows or changing records", () => {
  const original = structuredClone({ property, buy, mark });
  const result = run();
  assert(Math.abs(result.irrPct - 10) < 0.02);
  assert.equal(result.performance.asOfDate, "2025-01-01");
  assert.equal(result.performance.calculationStatus, "ok");
  assert.equal(result.xirrCashFlows.length, 2);
  assert.deepEqual({ property, buy, mark }, original);
  const late = { ...buy, id: "late", type: "INTEREST", date: "2025-01-15", amount: "900" };
  assert.equal(run([buy, late]).irrPct, result.irrPct);
  assert.equal(run([buy, late]).performance.afterValuationFlowCount, 1);
});

test("missing, conflicting or foreign evidence leaves XIRR unavailable with a reason", () => {
  for (const result of [
    run([]), run([buy], []), run([buy], [{ ...mark, amount: "1300" }]),
    run([{ ...buy, entityId: "other-owner" }]), run([{ ...buy, tenantId: "other-tenant" }]),
    run([{ ...buy, currency: "USD" }]), run([buy], [mark, { ...mark, id: "conflict", amount: "1200" }]),
    run([buy], [{ ...mark, valuationDate: "2026-01-01" }]),
  ]) {
    assert.equal(result.irrPct, null);
    assert(result.performance.unavailableReason);
  }
});

test("corrections, reversals, actual net receipts and capital improvements are counted once", () => {
  const changed = { ...buy, id: "changed", supersedesId: "buy", amount: "900" };
  const rent = { ...buy, id: "rent", type: "INTEREST", date: "2024-01-01",
    amount: "90", grossAmount: "100", withholdingTax: "10" };
  const work = { ...evidence, id: "work", propertyId: "home", improvementDate: "2024-01-01", amount: 50 };
  const result = run([buy, changed, rent], [mark], [work]);
  assert.deepEqual(result.xirrCashFlows.map((row: any) => row.amount), [-900, 90, -50, 1210]);
  const reversed = { ...changed, id: "reversed", supersedesId: "changed", entryKind: "REVERSAL" };
  assert.equal(run([buy, changed, reversed]).irrPct, null);
});

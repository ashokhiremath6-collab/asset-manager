import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateXIRR } from "../shared/xirr";
import { attachReviewedPromoterXirr } from "./reviewed-promoter-xirr";
import { fullHistoryScope as scope, projectReviewedFullStockHistories, reviewedFullStockHistories } from "./reviewed-full-stock-histories";

const history = reviewedFullStockHistories[0];
const holding: Record<string, any> = { id: history.holdingIds[0], tenantId: scope.tenantId, bucket: "PROMOTER",
  quantity: 290802, purchaseValue: 39701900, currentValue: 212081898.60,
  valuation: { asOfDate: "2026-10-09" }, irrPct: null };
const ledger = projectReviewedFullStockHistories<Record<string, any>>([], scope.tenantId);

test("Astec display uses all reviewed cash flows and the displayed dated terminal value without writes", () => {
  const before = structuredClone({ holding, ledger });
  const result = attachReviewedPromoterXirr([holding], ledger, scope.tenantId)[0];
  const expected = calculateXIRR([
    ...history.receipts.map(([date, action, , amount]) => ({
      date: new Date(`${date}T00:00:00Z`), amount: action === "BUY" ? -amount : amount })),
    { date: new Date("2026-10-09T00:00:00Z"), amount: holding.currentValue },
  ])! * 100;
  assert(Number.isFinite(result.irrPct));
  assert.equal(result.irrPct, expected);
  assert.equal(result.performance.calculatedXirr, expected);
  assert.equal(result.performance.calculationStatus, "ok");
  assert.deepEqual({ holding, ledger }, before);
  assert.equal(result.quantity, holding.quantity);
  assert.equal(result.purchaseValue, holding.purchaseValue);
  const repriced = attachReviewedPromoterXirr([{ ...holding, currentValue: 100000000 }], ledger, scope.tenantId)[0];
  assert.notEqual(repriced.irrPct, result.irrPct);
  console.log(`Astec dated XIRR: ${expected.toFixed(2)}%`);
});

test("scope, incomplete history, missing date and quantity mismatch never produce a guessed return", () => {
  assert.equal(attachReviewedPromoterXirr([holding], ledger, "other-tenant")[0], holding);
  const iifl = { ...holding, bucket: "IIFL" };
  assert.equal(attachReviewedPromoterXirr([iifl], ledger, scope.tenantId)[0], iifl);
  const missing = ledger.filter(row => row.reviewedScreenshotOrdinal !== 0);
  assert.equal(attachReviewedPromoterXirr([holding], missing, scope.tenantId)[0].irrPct, null);
  assert.equal(attachReviewedPromoterXirr([{ ...holding, quantity: 1 }], ledger, scope.tenantId)[0].irrPct, null);
  assert.equal(attachReviewedPromoterXirr([{ ...holding, valuation: null }], ledger, scope.tenantId)[0].irrPct, null);
});

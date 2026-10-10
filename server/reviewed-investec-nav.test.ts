import assert from "node:assert/strict";
import test from "node:test";
import { investecNavReview as r, reviewedInvestecHolding, reviewedInvestecSnapshot } from "./reviewed-investec-nav";
test("reviewed NAV and date agree across totals and holdings without changing source or cost", () => {
  const snap = { id: r.snapshotId, portfolioId: r.portfolioId, totalValue: r.originalValue, asOfDate: "2026-09-23" };
  const holding = { id: r.holdingId, snapshotId: r.snapshotId, currentValue: r.originalValue, quantity: 162.42, purchaseValue: 17737441.544999998 };
  const corrected = reviewedInvestecHolding(holding);
  assert.equal(reviewedInvestecSnapshot(snap).totalValue, corrected.currentValue);
  assert.equal(reviewedInvestecSnapshot(snap).asOfDate, "2026-09-30");
  assert.equal(corrected.purchaseValue, holding.purchaseValue);
  assert.equal(corrected.quantity, holding.quantity);
  assert.equal(holding.currentValue, r.originalValue);
  assert.deepEqual(reviewedInvestecHolding(corrected), corrected);
  assert.deepEqual(reviewedInvestecSnapshot(reviewedInvestecSnapshot(snap)), reviewedInvestecSnapshot(snap));
  assert.equal(reviewedInvestecSnapshot({ ...snap, portfolioId: "other" }).totalValue, r.originalValue);
  assert.equal(reviewedInvestecHolding({ ...holding, snapshotId: "new-statement" }).currentValue, r.originalValue);
  assert.equal(reviewedInvestecHolding({ ...holding, currentValue: 18000000 }).currentValue, 18000000);
});

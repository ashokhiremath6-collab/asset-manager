import test from "node:test";
import assert from "node:assert/strict";
import { approvedFund as f, approvedFundHistoryMatches, approvedFundHistorySummary,
  projectApprovedFundRestorationLinks, approvedFundUnitDifferenceAllowance } from "./approved-fund-restoration";
import { approvedFundRows, restoredFundPosition } from "./test-fixtures/approved-fund-restoration";
import { projectInvestmentPositionLinks } from "./investment-position-links";

test("exact reviewed source fingerprint includes both superseded audit records", () => {
  const rows = approvedFundRows();
  assert.equal(approvedFundHistoryMatches(rows), true);
  assert.equal(approvedFundHistoryMatches(rows.slice(0, 20)), false);
  const summary = approvedFundHistorySummary(rows);
  assert.equal(summary.purchases, 20);
  assert.equal(summary.recordedUnits, 40400.97137451172);
  assert.equal(summary.recordedInvested, 881435.6689453125);
  assert.equal(summary.verifiedXirr, false);
  assert.ok(Math.abs(summary.investedDifference - 24.271054687560536) < 1e-6);
});
test("restored position reconnects all retained records without altering any economic field", () => {
  const rows = approvedFundRows(), saved = structuredClone(rows), target = restoredFundPosition();
  const projected = projectApprovedFundRestorationLinks([target], rows);
  assert.deepEqual(rows, saved);
  for (let i = 0; i < rows.length; i++) {
    assert.equal(projected[i].portfolioId, target.portfolioId);
    assert.deepEqual({ ...projected[i], portfolioId: rows[i].portfolioId }, rows[i]);
  }
  const linked = projectInvestmentPositionLinks([target], [], projected, false);
  assert.ok(linked.every(r => !r.positionLinkBlocked));
});
test("different workspace, book, owner, identity or changed economics cannot inherit the repair", () => {
  for (const [field, value] of Object.entries({
    tenantId: "other", portfolioId: "other", entityId: "other", currency: "USD",
    quantity: 9999, amount: 99999, price: 11, tradeDate: "2020-01-01",
    appliedSnapshotId: "other", charges: 10, correctionOfTransactionId: "other",
  })) {
    const rows = approvedFundRows(); rows[0][field] = value;
    assert.equal(approvedFundHistoryMatches(rows), false, field);
    assert.deepEqual(projectApprovedFundRestorationLinks([restoredFundPosition()], rows), rows, field);
  }
});
test("duplicate targets and unapproved records are not automatically associated", () => {
  const rows = approvedFundRows(), target = restoredFundPosition();
  assert.deepEqual(projectApprovedFundRestorationLinks([target, { ...target, id: "other" }], rows), rows);
  assert.deepEqual(projectApprovedFundRestorationLinks([{ ...target, rawRowJson: {} }], rows), rows);
  const unrelated = { ...rows[0], id: "unrelated", appliedHoldingId: "unrelated" };
  assert.deepEqual(projectApprovedFundRestorationLinks([target], [...rows, unrelated]).at(-1), unrelated);
  assert.equal(projectApprovedFundRestorationLinks([], rows), rows);
  assert.equal(f.quantity, 40400);
});
test("approved unit allowance applies only to the unchanged restored position and full history", () => {
  const rows = approvedFundRows(), h = restoredFundPosition(), saved = structuredClone(rows);
  assert.ok(Math.abs(approvedFundUnitDifferenceAllowance(h, rows)! - 0.97137451172) < 1e-7);
  const projected = projectApprovedFundRestorationLinks([h], rows);
  assert.ok(approvedFundUnitDifferenceAllowance(h, projected)! > 0.971);
  assert.equal(approvedFundUnitDifferenceAllowance({ ...h, quantity: 40399 }, rows), null);
  assert.equal(approvedFundUnitDifferenceAllowance({ ...h, accountId: "other" }, rows), null);
  assert.equal(approvedFundUnitDifferenceAllowance({ ...h, rawRowJson: {} }, rows), null);
  assert.equal(approvedFundUnitDifferenceAllowance(h, rows.slice(1)), null);
  assert.equal(approvedFundUnitDifferenceAllowance(h, rows.map((r, i) => i ? r : { ...r, quantity: 10001 })), null);
  assert.equal(approvedFundUnitDifferenceAllowance(h, rows.map(r => ({ ...r, tenantId: "other" }))), null);
  assert.deepEqual(rows, saved);
});

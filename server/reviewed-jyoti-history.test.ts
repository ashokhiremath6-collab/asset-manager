import { test } from "node:test";
import assert from "node:assert/strict";
import { jyotiReview as s, projectReviewedJyotiHistory, reviewedJyotiMutationBlocked, isReviewedJyotiExitedHolding } from "./reviewed-jyoti-history";
import { selectDashboardSnapshotForScope } from "./dashboard-snapshot-scope";
import { projectClosedStockLedgerHistory } from "./closed-stock-ledger-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
const rows: Array<Record<string, any>> = s.notes.flatMap(n => Array.from({ length: n.count }, (_, i) => ({
  ...s, currency: "INR", entityId: n.action === "BUY" ? null : s.entityId,
  id: `${n.id}:${i}`, contractNoteImportId: n.id, action: n.action, tradeDate: n.date,
  quantity: i ? 1 : 46000 - n.count + 1,
  amount: i ? Math.fround(n.cash / n.count) : Math.fround(n.cash - (n.count - 1) * Math.fround(n.cash / n.count)),
})));
rows.push({ ...s, id: s.manualId, currency: "INR", action: "BUY", quantity: 46000, amount: 679420, tradeDate: "2025-10-16" });
test("Approved broker purchase and sale close at zero; manual purchase stays as excluded audit evidence", () => {
  const result = projectReviewedJyotiHistory(rows, s.tenantId);
  const active = result.filter(r => !r.reconciliationLockExcluded);
  assert.equal(active.reduce((sum, r) => sum + (r.action === "BUY" ? r.quantity : -r.quantity), 0), 0);
  assert(result.every(r => r.positionLinkHistorical && !r.positionLinkBlocked));
  result.forEach((r, i) => assert.equal(r.amount, rows[i].amount));
  assert.deepEqual(projectReviewedJyotiHistory(result, s.tenantId), result);
  assert(projectReviewedJyotiHistory(rows.slice(1), s.tenantId).every(r => r.positionLinkBlocked));
  rows.forEach(r => assert(reviewedJyotiMutationBlocked(r, "delete")));
  assert(!reviewedJyotiMutationBlocked({ ...rows[0], contractNoteImportId: "new", entityId: s.entityId, tradeDate: "2026-10-11" }, "create"));
  assert(isReviewedJyotiExitedHolding({ id: s.holdingIds[0], entityId: s.entityId }, s.tenantId));
  assert(!isReviewedJyotiExitedHolding({ id: s.holdingIds[0], entityId: "other" }, s.tenantId));
});
test("Current holdings exclude the reviewed exit without falling back to an older snapshot or changing evidence", () => {
  const holding = { id: s.holdingIds[0], entityId: s.entityId, quantity: 46000, purchaseValue: 679516.5625 };
  const entries = [
    { latest: { id: "latest", asOfDate: "2026-09-30" }, holdings: [holding] },
    { latest: { id: "older", asOfDate: "2025-10-31" }, holdings: [{ ...holding, id: s.holdingIds[1] }] },
  ];
  const before = structuredClone(entries);
  const selected = selectDashboardSnapshotForScope({ id: s.portfolioId, type: "DIRECT_EQUITY" }, entries, null, false);
  assert.equal(selected?.holdings.length, 0);
  assert.deepEqual(entries, before);
  const otherOwner = { ...holding, entityId: "other" };
  assert.equal(selectDashboardSnapshotForScope({ id: s.portfolioId, type: "DIRECT_EQUITY" },
    [{ ...entries[0], holdings: [otherOwner] }], null, false)?.holdings.length, 1);
});
test("Final history adapter retains one closed broker cycle and no duplicate purchase cash", () => {
  const active = projectReviewedJyotiHistory(rows, s.tenantId).filter(r => !r.reconciliationLockExcluded);
  const finalRows = projectClosedStockLedgerHistory(active.map(r => ({ ...r, name: "Jyoti Structures Ltd" })) as any);
  const report = buildDirectEquityCompleteHistory({ holdings: [], ledgerRows: finalRows, terminalDate: "2026-10-10" });
  const position = report.currencies[0].securities[0];
  assert.equal(report.currencies[0].securities.length, 1);
  assert.equal(position.quantityReconciliation.ledgerQuantity, 0);
  assert.equal(position.quantityReconciliation.currentQuantity, 0);
  assert.equal(position.quantityReconciliation.status, "MATCHED");
  assert(position.xirrPct != null);
});

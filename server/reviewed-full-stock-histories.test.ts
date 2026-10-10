import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewedFullStockHistories as histories, fullHistoryScope as scope, projectReviewedFullStockHistories as project,
  reviewedFullHistoryMutationBlocked as blocked, reviewedPromoterCashFlows } from "./reviewed-full-stock-histories";
test("Every distinct screenshot row is recorded and both complete unit histories reconcile", () => {
  const rows: any[] = project<any>([], scope.tenantId);
  assert.equal(rows.length, 59);
  // These are the two screenshot baselines. Virtual Galaxy additionally requires its saved broker receipts.
  for (const h of histories.filter(history => ["astec-promoter", "agarwal-ashok"].includes(history.key))) {
    const related = rows.filter((r: any) => r.reviewedScreenshotHistory === h.key);
    assert.equal(related.length, h.receipts.length);
    assert.equal(related.reduce((sum: number, r: any) => sum + (r.action === "BUY" ? r.quantity : r.action === "SELL" ? -r.quantity : 0), 0), h.closingUnits);
    related.forEach((r: any) => assert(blocked(r, "delete")));
  }
  assert.deepEqual(project(rows, scope.tenantId), rows);
  assert.deepEqual(project([], "different-tenant"), []);
});
test("Ashok's approved 24-entry Agarwal baseline is immutable and locks existing history", () => {
  const h = histories.find(history => history.key === "agarwal-ashok")!;
  assert.equal(h.receipts.length, 24);
  assert(Object.isFrozen(h));
  assert(Object.isFrozen(h.holdingIds));
  assert(Object.isFrozen(h.receipts));
  h.receipts.forEach(receipt => assert(Object.isFrozen(receipt)));
  const original = h.receipts[0][3];
  assert.equal(Reflect.set(h.receipts[0], "3", original + 1), false);
  assert.equal(h.receipts[0][3], original);
  const rows: any[] = project<any>([], scope.tenantId).filter(row => row.reviewedScreenshotHistory === h.key);
  assert.equal(rows.reduce((sum, row) => sum + (row.action === "BUY" ? row.quantity : row.action === "SELL" ? -row.quantity : 0), 0), 188);
  rows.forEach(row => {
    assert(blocked(row, "update"));
    assert(blocked(row, "delete"));
  });
  assert(!blocked({ ...scope, id: "later-trade", isin: h.isin, currency: "INR", tradeDate: "2026-10-11" }, "create"));
});
test("Saved cash is retained and the rejected July sale is retired without deleting raw evidence", () => {
  const h = histories[1];
  const existing = { ...scope, id: "existing-buy", currency: "INR", isin: h.isin, appliedHoldingId: h.holdingIds[0],
    action: "BUY", tradeDate: "2022-11-02", quantity: 35, amount: Math.fround(45495.10) };
  const unmatched = { ...existing, id: "unmatched-sale", appliedHoldingId: null, action: "SELL", quantity: 2200,
    tradeDate: "2025-07-15", amount: 9664918.158691406, contractNoteImportId: "7752638f-0243-4516-aaef-7ffe97343d8a" };
  const result: any[] = project<any>([existing, unmatched], scope.tenantId);
  assert.equal(result.length, 59);
  assert.equal(result.find(r => r.id === existing.id)?.amount, existing.amount);
  assert(!result.some(r => r.id === unmatched.id));
  assert.equal(unmatched.quantity, 2200);
  assert.equal(unmatched.amount, 9664918.158691406);
  assert.deepEqual(project(result, scope.tenantId), result);
  const changed = { ...unmatched, amount: unmatched.amount + 100 };
  assert(project<any>([changed], scope.tenantId).some(row => row.id === changed.id));
  const otherOwner = { ...unmatched, entityId: "another-owner" };
  assert(project<any>([otherOwner], scope.tenantId).some(row => row.id === otherOwner.id));
  assert(!blocked({ ...existing, id: "new", tradeDate: "2026-10-11" }, "create"));
});
test("Promoter broker fills are reused, not duplicated, and promoter flows remain separate", () => {
  const h = histories[0];
  const fills = [
    { ...scope, id: "fill-1", currency: "INR", isin: h.isin, entityId: scope.entityId,
      action: "SELL", tradeDate: "2025-12-02", quantity: 2000, amount: 1600000, contractNoteImportId: "note", notes: "Original broker evidence" },
    { ...scope, id: "fill-2", currency: "INR", isin: h.isin, entityId: scope.entityId,
      action: "SELL", tradeDate: "2025-12-02", quantity: 3100, amount: 2488551.59, contractNoteImportId: "note" },
  ];
  const ledger: any[] = project<any>(fills, scope.tenantId);
  const linked = ledger.filter(r => r.reviewedScreenshotHistory === h.key && r.tradeDate === "2025-12-02");
  assert.equal(linked.length, 2);
  assert.equal(linked.reduce((sum, r) => sum + r.quantity, 0), 5100);
  assert.equal(linked[0].notes, fills[0].notes);
  const flows = reviewedPromoterCashFlows(ledger, [], scope.tenantId);
  assert(flows.every(row => row.assetClass === "PROMOTER" && row.assetId === h.holdingIds[0]));
  assert.equal(flows.filter(r => r.type === "DIVIDEND" && r.date === "2022-07-19").length, 2);
  const prior = flows.filter(r => r.type === "DIVIDEND" && r.date === "2022-07-19").slice(0, 1);
  assert.equal(reviewedPromoterCashFlows(ledger, prior, scope.tenantId)
    .filter(r => r.type === "DIVIDEND" && r.date === "2022-07-19").length, 2);
  assert.deepEqual(reviewedPromoterCashFlows(ledger, prior, "other-tenant"), prior);
});

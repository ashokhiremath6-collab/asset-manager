import test from "node:test";
import assert from "node:assert/strict";
import { projectReviewedStockHistoryLinks } from "./reviewed-stock-history-links";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";

const scope = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  entityId: "d084b7a2-da10-4648-9469-df199d14ebf9", currency: "INR",
};
const holding = {
  ...scope, id: "ecff90e7-14f0-48d2-a77f-e44f5a5fea5b",
  securityId: "ad8f2f07-e147-441e-bf8e-cadd7c797a25",
  companyName: "Dr Agarwals Eye Hospital Ltd.", quantity: 37352, currentValue: 192792348,
};
const base = { ...scope, name: holding.companyName, action: "BUY", entryMode: "APPLIED", quantity: 37352,
  price: 3633, amount: 135699810 };
const original = { ...base, id: "f190598a-9394-41d5-8ae1-93a246b8bff1", tradeDate: "2026-08-25" };
const reversal = { ...base, id: "59077ddd-db61-4ea0-8f26-73d831e8f72c", tradeDate: "2026-08-25",
  action: "SELL", amount: -135699810, reversalOfTransactionId: original.id };
const obsolete = { ...base, id: "90faf17f-0091-4457-94c7-3906984b3125", tradeDate: "2024-04-01",
  appliedHoldingId: "c0cd0162-f640-4b2f-bb02-f84a39e2f6a0", correctionOfTransactionId: original.id,
  positionLinkBlocked: true, positionLinkSourceMissing: false };
const buy = { ...scope, name: holding.companyName, action: "BUY", entryMode: "HISTORY_ONLY",
  appliedHoldingId: holding.id, tradeDate: "2022-10-19" };
const confirmed = [
  { ...buy, id: "a47af264-9744-4801-be95-132eeedfe11b", quantity: 36502, price: 800, amount: 29201600 },
  { ...buy, id: "e91c59ef-af5a-413c-8d0d-cd40f59edc0e", quantity: 850, price: Math.fround(779.63), amount: 662685.5 },
];
const rows = [original, reversal, obsolete, ...confirmed];

test("only the approved opening chain is superseded; current and unrelated histories remain unchanged", () => {
  const sibling = { ...holding, id: "6c855b0b-dd72-4786-870e-8a98d11d4880",
    quantity: 64650, currentValue: 333690975 };
  const siblingBuy = { ...buy, id: "bf73ad0f-c855-44db-85bf-ff4702d4b142",
    appliedHoldingId: sibling.id, tradeDate: "2022-04-01", quantity: 64650, price: 800, amount: 51720000 };
  const exited = { ...buy, id: "unrelated-exited-sale", appliedHoldingId: "unrelated-exited",
    action: "SELL", quantity: 10, price: 100, amount: 1000 };
  const evidence = [...rows, siblingBuy, exited];
  const before = structuredClone({ holding, sibling, evidence });
  const projected = projectReviewedStockHistoryLinks([holding, sibling], evidence);
  assert.equal(projected.length, evidence.length, "all original audit entries retained");
  assert.deepEqual(projected.slice(3), evidence.slice(3), "confirmed purchases and unrelated histories unchanged");
  assert.equal(projected[2].appliedHoldingId, holding.id, "obsolete opening appears in this position's superseded audit");
  assert.deepEqual(selectCurrentLedgerVersions(projected).map(row => row.id),
    [...confirmed, siblingBuy, exited].map(row => row.id), "no old ancestor purchase is resurrected");
  const targetRows = projected.filter(row => row.appliedHoldingId === holding.id);
  const report = buildDirectEquityCompleteHistory({
    holdings: [holding], ledgerRows: targetRows, terminalDate: "2026-10-09",
  });
  const result = report.currencies[0].securities;
  assert.equal(result.length, 1);
  assert.equal(result[0].quantityReconciliation.status, "MATCHED");
  assert.equal(result[0].quantityReconciliation.ledgerQuantity, 37352);
  assert.equal(result[0].flows.find(row => row.amount < 0)?.date, "2022-10-19");
  assert.equal(result[0].flows.find(row => row.amount < 0)?.amount, -29864285.5);
  assert.deepEqual({ holding, sibling, evidence }, before);
  assert.deepEqual(projectReviewedStockHistoryLinks([holding, sibling], projected), projected);
});

test("changed evidence, ownership, missing chain or later corrections cannot inherit approval", () => {
  for (const changes of [{ amount: 135700000 }, { quantity: 37353 }, { currency: "USD" },
    { entityId: "other" }, { tradeDate: "2024-04-02" }]) {
    const changed = [original, reversal, { ...obsolete, ...changes }, ...confirmed];
    assert.deepEqual(projectReviewedStockHistoryLinks([holding], changed), changed);
  }
  const missing = [obsolete, ...confirmed];
  assert.deepEqual(projectReviewedStockHistoryLinks([holding], missing), missing);
  const corrected = [...rows, { ...obsolete, id: "later-correction", correctionOfTransactionId: obsolete.id }];
  assert.deepEqual(projectReviewedStockHistoryLinks([holding], corrected), corrected);
  const changedPurchase = [...rows.slice(0, 3), { ...confirmed[0], amount: 29201604 }, confirmed[1]];
  assert.deepEqual(projectReviewedStockHistoryLinks([holding], changedPurchase), changedPurchase);
  assert.deepEqual(projectReviewedStockHistoryLinks([{ ...holding, id: "replacement" }], rows), rows);
  assert.deepEqual(projectReviewedStockHistoryLinks([{ ...holding, rawRowJson: { __removedDirectStock: true } }], rows), rows);
});

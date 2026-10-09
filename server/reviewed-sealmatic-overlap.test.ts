import test from "node:test";
import assert from "node:assert/strict";
import { projectReviewedStockHistoryLinks } from "./reviewed-stock-history-links";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";

const scope = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62", currency: "INR",
};
const holding = {
  ...scope, id: "0939d54d-4334-4694-a0e9-3484b8e8fc70", accountId: "18536078",
  securityId: "be6b29cf-ecbc-4be2-abd9-088059bf2b89",
  companyName: "Sealmatic India Ltd", quantity: 540, purchaseValue: 215100, currentValue: 226719,
};
const manual = {
  ...scope, id: "5674b7f3-494b-4049-b825-7e733bb80da3",
  appliedHoldingId: holding.id, appliedSnapshotId: "bbb81404-eb2f-49fe-89bb-b877fce53444",
  name: "Sealmatic India Ltd", action: "BUY", tradeDate: "2026-08-03",
  quantity: 540, price: Math.fround(398.73), amount: 215314.2, entryMode: "HISTORY_ONLY",
};
const fill = {
  ...scope, name: "SEALMATIC INDIA LIMI", isin: "INE0O4601016", ticker: "SEALMATIC",
  action: "BUY", tradeDate: "2026-08-03", entryMode: "HISTORY_ONLY",
  contractNoteImportId: "cfa726c3-7c38-463a-94ae-a78e433a21b1", reconciliationStatus: "RECORDED_NEW",
};
const rows = [
  manual,
  { ...fill, id: "84ad25aa-bd7c-4cf0-b3f3-3a26695f6f8c", quantity: 360, price: 400, amount: 144144 },
  { ...fill, id: "f182ddc5-70a6-4b27-ac57-b48a121b0ba0", quantity: 180, price: 395, amount: 71171.1 },
];

test("reviewed broker fills produce one 540-share history and one unchanged purchase cash flow", () => {
  const before = structuredClone({ holding, rows });
  const projected = projectReviewedStockHistoryLinks([holding], rows);
  const report = buildDirectEquityCompleteHistory({
    holdings: [holding], ledgerRows: projected, terminalDate: "2026-10-09",
  });
  const securities = report.currencies[0].securities;
  assert.equal(securities.length, 1);
  assert.equal(securities[0].quantityReconciliation.status, "MATCHED");
  assert.equal(securities[0].quantityReconciliation.ledgerQuantity, 540);
  assert.equal(securities[0].flows.filter(r => r.amount < 0).length, 1);
  assert.equal(securities[0].flows.find(r => r.amount < 0)?.amount, -215314.2);
  assert.equal(securities[0].reconciliation.matchedContractRows, 2);
  assert.equal(projected[1].appliedHoldingId, holding.id, "broker evidence is also connected in position history");
  assert.equal(projected[2].appliedHoldingId, holding.id);
  assert.equal(report.currencies[0].consolidated.xirrCoverage?.excludedPositionCount, 0);
  assert.deepEqual({ holding, rows }, before);
  assert.deepEqual(projectReviewedStockHistoryLinks([holding], projected), projected);
});

test("changed financial evidence, ownership, replacement or reversal cannot reuse the approval", () => {
  for (const change of [{ amount: 144145 }, { quantity: 361 }, { entityId: "other" },
    { currency: "USD" }, { tradeDate: "2026-08-04" }, { reconciliationStatus: "CONFLICT" }]) {
    const changed = [manual, { ...rows[1], ...change }, rows[2]];
    assert.deepEqual(projectReviewedStockHistoryLinks([holding], changed), changed);
  }
  for (const change of [{ accountId: "other" }, { securityId: "other" }, { id: "replacement" },
    { rawRowJson: { __removedDirectStock: true } }]) {
    assert.deepEqual(projectReviewedStockHistoryLinks([{ ...holding, ...change }], rows), rows);
  }
  const reversed = [...rows, { ...manual, id: "reversal", action: "SELL",
    reversalOfTransactionId: manual.id }];
  assert.deepEqual(projectReviewedStockHistoryLinks([holding], reversed), reversed);
  const changedManual = [{ ...manual, amount: 215315.1 }, ...rows.slice(1)];
  assert.deepEqual(projectReviewedStockHistoryLinks([holding], changedManual), changedManual);
});

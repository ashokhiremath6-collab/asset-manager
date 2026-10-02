import assert from "node:assert/strict";
import test from "node:test";
import { projectStockLedgerSnapshotLinks, resolveStockLedgerSnapshotLinks } from "./stock-ledger-snapshot-links";
import { projectReviewedStockHistoryLinks } from "./reviewed-stock-history-links";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";

const scope = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
  entityId: "d084b7a2-da10-4648-9469-df199d14ebf9", currency: "INR",
};
const purchase = {
  ...scope, id: "ec9a3b9a-7a2e-4990-9bdc-a0e8ae93f6e1",
  appliedHoldingId: "682e531d-6f5d-4f9d-af94-18de578a04e9",
  appliedSnapshotId: "faa5eb74-5e41-4610-a588-c2b29034d2da",
  action: "BUY", entryMode: "APPLIED", tradeDate: "2026-09-03",
  quantity: 1800, price: 387.01, amount: 696618, name: "Original evidence",
};
const holding = {
  ...scope, id: "c0b1139c-eb6a-457f-8250-4143971bbfb0",
  securityId: "90f05435-6b97-4e58-a96a-c75adba72610",
  ticker: "SEAL",
  quantity: 1800, purchaseValue: 696600, purchaseDate: "2026-08-25",
  currentValue: 750000, terminalDate: "2026-10-01", companyName: "Display name is not identity",
};
const report = (rows: any[]) => buildDirectEquityCompleteHistory({
  holdings: [holding], ledgerRows: prepareDirectStockWorkingHistory([holding], rows),
  terminalDate: "2026-10-01",
});

test("reviewed stock purchase uses its actual dated flow once, without changing balances or evidence", () => {
  const original = structuredClone({ holding, purchase });
  const rows = projectStockLedgerSnapshotLinks([holding], [], [purchase]);
  assert.equal(rows[0].appliedHoldingId, holding.id);
  assert.equal(rows[0].positionLinkBlocked, false);
  const before = report([{
    ...purchase, positionLinkBlocked: true, positionLinkSourceMissing: true,
  }]);
  assert.equal(before.currencies[0].consolidated.xirrPct, null);
  const after = report(rows);
  assert.equal(after.currencies[0].securities.length, 1);
  assert.equal(after.currencies[0].securities[0].quantityReconciliation.status, "MATCHED");
  assert.notEqual(after.currencies[0].consolidated.xirrPct, null);
  assert.equal(after.currencies[0].consolidated.terminalValue, holding.currentValue);
  assert.deepEqual(after.currencies[0].consolidated.flows.map(f => [f.date, f.amount]),
    [["2026-09-03", -696618], ["2026-10-01", 750000]]);
  assert.deepEqual({ holding, purchase }, original);
  assert.deepEqual(projectStockLedgerSnapshotLinks([holding], [], rows), rows);
});

test("database-backed stock resolver applies the same read-only association", async () => {
  const tx = {
    select: () => ({ from: () => ({ innerJoin: () => ({
      innerJoin: () => ({ where: async () => [] }),
    }) }) }),
  };
  const rows = await resolveStockLedgerSnapshotLinks(tx, scope.tenantId, [holding], [purchase]);
  assert.deepEqual(rows, projectStockLedgerSnapshotLinks([holding], [], [purchase]));
});

test("review follows only a unique approved position lineage across snapshots", () => {
  const successor = { ...holding, id: "next-snapshot-row", positionId: holding.id };
  assert.equal(projectStockLedgerSnapshotLinks([successor], [], [purchase])[0].appliedHoldingId, successor.id);
  assert.equal(projectStockLedgerSnapshotLinks([holding, successor], [], [purchase])[0].positionLinkBlocked, true);
});

test("changed transaction facts, scope, identifiers and missing-source state remain blocked", () => {
  const blocked = { ...purchase, positionLinkBlocked: true, positionLinkSourceMissing: true };
  for (const change of [
    { id: "another" }, { tenantId: "another" }, { portfolioId: "another" }, { entityId: "another" },
    { appliedHoldingId: "another" }, { appliedSnapshotId: "another" }, { entryMode: "HISTORY_ONLY" },
    { action: "SELL" }, { tradeDate: "2026-09-04" }, { quantity: 1801 }, { amount: 696600 },
    { price: 388 }, { currency: "USD" }, { contractNoteImportId: "note" }, { isin: "OTHER" },
    { ticker: "OTHER" }, { positionLinkSourceMissing: false }, { positionLinkHistorical: true },
    { positionLinkSourceVerified: true }, { positionLinkBlocked: false },
  ]) {
    const row = { ...blocked, ...change };
    assert.deepEqual(projectReviewedStockHistoryLinks([holding], [row]), [row], JSON.stringify(change));
  }
});

test("changed, replaced, removed and foreign target positions do not inherit the review", () => {
  for (const change of [
    { id: "new-position" }, { positionId: "new-position" }, { securityId: "another" },
    { portfolioId: "another" }, { entityId: "another" }, { currency: "USD" }, { accountId: "folio" },
    { isin: "OTHER" }, { ticker: "OTHER" }, { quantity: 1799 }, { purchaseValue: 696618 },
    { rawRowJson: { __removedDirectStock: true } },
  ]) {
    assert.equal(projectStockLedgerSnapshotLinks([{ ...holding, ...change }], [], [purchase])[0]
      .positionLinkBlocked, true, JSON.stringify(change));
  }
  assert.equal(projectStockLedgerSnapshotLinks([], [], [purchase])[0].positionLinkBlocked, true);
});

test("a known contradictory source cannot be bypassed by the reviewed missing-source rule", () => {
  const source = { ...holding, id: purchase.appliedHoldingId, entityId: "another-owner" };
  assert.equal(projectStockLedgerSnapshotLinks([holding], [source], [purchase])[0].positionLinkBlocked, true);
});
import { test } from "node:test";
import assert from "node:assert/strict";
import { projectStockLedgerSnapshotLinks } from "./stock-ledger-snapshot-links";
import { calculateStockHoldingPerformance } from "./stock-holding-performance";
import { prepareDirectStockWorkingHistory } from "./direct-stock-working-history";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";

const current = { id: "new", portfolioId: "book", entityId: "owner", currency: "INR",
  companyName: "Example listed stock", isin: "INE860A01027", quantity: 150,
  purchaseValue: 199770.33, currentValue: 188745, terminalDate: "2026-09-17" };
const source = { ...current, id: "old" };
const fills = [2, 6, 8, 2, 8, 2, 2].map((quantity, index) => ({
  id: `fill-${index}`, portfolioId: "book", entityId: "owner", currency: "INR",
  name: current.companyName, isin: current.isin, action: "BUY", tradeDate: "2026-08-17",
  quantity, amount: quantity * 1331.6, appliedHoldingId: null as string | null,
}));
const manual = { ...fills[0], id: "manual", isin: null, quantity: 120, amount: 159782.4, appliedHoldingId: "old" };
const options = { holding: current, portfolioId: "book", currency: "INR",
  snapshotDate: "2026-09-15", allowIdentityMatch: true,
  acceptedValuation: { asOfDate: "2026-09-17", value: 188745 } };

test("a cloned stock uses its explicitly linked older manual purchase in list, detail and report XIRR", () => {
  const original = [...fills, manual];
  assert.equal(calculateStockHoldingPerformance({ ...options, transactions: original }).calculatedXirr, null);
  const linked = projectStockLedgerSnapshotLinks([current], [source], original);
  assert.equal(linked.at(-1)!.appliedHoldingId, "new");
  assert.equal(manual.appliedHoldingId, "old", "the original ledger evidence is immutable");
  assert.equal(linked.length, original.length);
  const detail = calculateStockHoldingPerformance({ ...options, transactions: linked });
  assert.notEqual(detail.calculatedXirr, null);
  const report = buildDirectEquityCompleteHistory({
    holdings: [{ ...current, workingHistoryKey: current.id }],
    ledgerRows: prepareDirectStockWorkingHistory([current], linked),
    terminalDate: current.terminalDate,
  });
  const security = report.currencies[0].securities[0];
  assert.equal(security.quantityReconciliation.status, "MATCHED");
  assert.equal(security.xirrPct, detail.calculatedXirr);
  assert.equal(security.flowCount, 2, "same-date purchases aggregate, plus one terminal value");
});

test("cross-snapshot links require a unique exact security in the same owner, book and currency", () => {
  for (const change of [
    { entityId: "other" }, { portfolioId: "other" }, { currency: "USD" },
    { isin: "OTHER" }, { rawRowJson: { __removedDirectStock: true } },
  ]) {
    assert.equal(projectStockLedgerSnapshotLinks([{ ...current, ...change }], [source], [manual])[0].appliedHoldingId, "old");
  }
  assert.equal(projectStockLedgerSnapshotLinks([current, { ...current, id: "duplicate" }], [source], [manual])[0].appliedHoldingId, "old");
  assert.equal(projectStockLedgerSnapshotLinks([current], [], [manual])[0].appliedHoldingId, "old");
  assert.equal(projectStockLedgerSnapshotLinks([current], [source], [{ ...manual, entityId: "other" }])[0].appliedHoldingId, "old");
  assert.equal(projectStockLedgerSnapshotLinks([current], [source], [{ ...manual, isin: "OTHER" }])[0].appliedHoldingId, "old");
});

test("curated security identity survives a snapshot change, but names alone never reconnect history", () => {
  const prior = { ...source, isin: null, securityId: "curated" };
  const latest = { ...current, isin: null, securityId: "curated" };
  assert.equal(projectStockLedgerSnapshotLinks([latest], [prior], [manual])[0].appliedHoldingId, "new");
  assert.equal(projectStockLedgerSnapshotLinks([{ ...latest, securityId: null }], [{ ...prior, securityId: null }], [manual])[0].appliedHoldingId, "old");
  assert.equal(projectStockLedgerSnapshotLinks([current], [source], [{ ...manual, appliedHoldingId: "new" }])[0].appliedHoldingId, "new");
});